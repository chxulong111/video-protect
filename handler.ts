import { createCipheriv, randomBytes } from 'crypto';
import { PassThrough } from 'stream';
import {
    Handler, SystemModel, ValidationError, nanoid,
} from 'hydrooj';

const tokenStore = new Map<string, {
    url: string; key: Buffer; iv: Buffer; expires: number;
}>();
let cleanupTimer: ReturnType<typeof setInterval> | null = null;

function ensureCleanup() {
    if (cleanupTimer) return;
    cleanupTimer = setInterval(() => {
        const now = Date.now();
        for (const [k, v] of tokenStore) {
            if (v.expires <= now) tokenStore.delete(k);
        }
    }, 5 * 60 * 1000);
    if (cleanupTimer.unref) cleanupTimer.unref();
}

export function createToken(ossUrl: string): { token: string; key: string; iv: string } {
    ensureCleanup();
    const token = nanoid(32);
    const key = randomBytes(32);
    const iv = randomBytes(16);
    tokenStore.set(token, { url: ossUrl, key, iv, expires: Date.now() + 10 * 60 * 1000 });
    if (tokenStore.size > 2000) {
        const sorted = Array.from(tokenStore.entries())
            .sort((a, b) => a[1].expires - b[1].expires);
        for (let i = 0; i < 200; i++) tokenStore.delete(sorted[i][0]);
    }
    return { token, key: key.toString('base64'), iv: iv.toString('base64') };
}

function lookupToken(token: string) {
    const e = tokenStore.get(token);
    if (!e || e.expires <= Date.now()) { if (e) tokenStore.delete(token); return null; }
    return e;
}

export class VideoProxyHandler extends Handler {
    noCheckPermView = true;
    notUsage = true;

    async get({ t }: { t?: string }) {
        if (!t) throw new ValidationError('Missing token');
        const entry = lookupToken(t);
        if (!entry) throw new ValidationError('Invalid or expired token');
        if (!(SystemModel.get('video-protect.enabled') ?? true)) throw new ValidationError('Disabled');

        const ossEp = SystemModel.get('video-protect.ossEndpoint') || '';
        const ossAk = SystemModel.get('video-protect.ossAccessKey') || '';
        const ossSk = SystemModel.get('video-protect.ossSecretKey') || '';
        const ossBucket = SystemModel.get('video-protect.ossBucket') || '';
        const ossRegion = SystemModel.get('video-protect.ossRegion') || 'oss-cn-hangzhou';
        if (!ossEp || !ossAk || !ossSk || !ossBucket) throw new ValidationError('OSS not configured');

        try {
            // eslint-disable-next-line @typescript-eslint/no-var-requires
            const { S3Client, GetObjectCommand } = require('@aws-sdk/client-s3');
            const client = new S3Client({
                endpoint: ossEp,
                region: ossRegion,
                credentials: { accessKeyId: ossAk, secretAccessKey: ossSk },
                forcePathStyle: false,
            });

            const parsedUrl = new URL(entry.url);
            const objectKey = decodeURIComponent(parsedUrl.pathname.replace(/^\//, ''));
            if (!objectKey) throw new Error('Cannot determine object key');

            const result = await client.send(new GetObjectCommand({
                Bucket: ossBucket,
                Key: objectKey,
            }));

            // 流式加密：边从 OSS 读，边加密，边发送（不需等完整下载）
            const cipher = createCipheriv('aes-256-ctr', entry.key, entry.iv);
            const pt = new PassThrough();

            (async () => {
                try {
                    for await (const chunk of result.Body as AsyncIterable<Buffer>) {
                        pt.write(cipher.update(chunk));
                    }
                    pt.write(cipher.final());
                    pt.end();
                } catch (e: any) {
                    pt.destroy(e);
                }
            })();

            this.response.type = 'application/octet-stream';
            this.response.disposition = 'inline';
            if (result.ContentLength) {
                this.response.addHeader('Content-Length', String(result.ContentLength));
            }
            this.response.body = pt;
        } catch (e: any) {
            console.error('[video-protect] Error:', e.message);
            this.response.status = 502;
            this.response.type = 'text/plain; charset=utf-8';
            this.response.body = 'Proxy error';
        }
    }
}
