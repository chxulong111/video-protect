import {
    Context, Schema, SystemModel,
} from 'hydrooj';
import type MarkdownIt from 'markdown-it';
import { VideoProxyHandler, createToken } from './handler';

declare module 'hydrooj' {
    interface ModuleInterfaces {
        richmedia: {
            get: (service: string, src: string, md: MarkdownIt) => string | null;
        };
    }
}

function decodeHtmlEntities(str: string): string {
    return str
        .replace(/&amp;/g, '&')
        .replace(/&lt;/g, '<')
        .replace(/&gt;/g, '>')
        .replace(/&quot;/g, '"')
        .replace(/&#x27;/g, "'")
        .replace(/&#39;/g, "'");
}

function getMimeType(src: string): string {
    if (/\.(ogg|ogv)$/i.test(src)) return 'video/ogg';
    if (/\.webm$/i.test(src)) return 'video/webm';
    return 'video/mp4';
}

export function apply(ctx: Context) {
    ctx.i18n.load('zh', {
        'video-protect': '视频保护',
        'video-protect.enabled': '启用视频下载保护',
        'video-protect.ossEndpoint': 'OSS 端点',
        'video-protect.ossBucket': 'OSS Bucket',
        'video-protect.ossAccessKey': 'OSS AccessKey',
        'video-protect.ossSecretKey': 'OSS SecretKey',
        'video-protect.ossRegion': 'OSS 地域',
    });
    ctx.i18n.load('en', {
        'video-protect': 'Video Protect',
        'video-protect.enabled': 'Enable protection',
        'video-protect.ossEndpoint': 'OSS Endpoint',
        'video-protect.ossBucket': 'OSS Bucket',
        'video-protect.ossAccessKey': 'OSS AccessKey',
        'video-protect.ossSecretKey': 'OSS SecretKey',
        'video-protect.ossRegion': 'OSS Region',
    });

    ctx.setting.SystemSetting(Schema.object({
        'video-protect': Schema.object({
            enabled: Schema.boolean().default(true).description('Enable'),
            ossEndpoint: Schema.string().default('').description('OSS endpoint'),
            ossBucket: Schema.string().default('').description('OSS bucket'),
            ossAccessKey: Schema.string().default('').description('OSS AccessKey'),
            ossSecretKey: Schema.string().role('secret').default('').description('OSS SecretKey'),
            ossRegion: Schema.string().default('oss-cn-hangzhou').description('OSS region'),
        }).description('Video protection'),
    }));

    ctx.Route('video_proxy', '/video-proxy', VideoProxyHandler);

    const videoModule = {
        get(_service: string, src: string, _md: MarkdownIt): string | null {
            const enabled = SystemModel.get('video-protect.enabled') ?? true;
            if (!enabled) return null;

            const ossEp = SystemModel.get('video-protect.ossEndpoint') || '';
            const ossAk = SystemModel.get('video-protect.ossAccessKey') || '';
            const ossSk = SystemModel.get('video-protect.ossSecretKey') || '';
            const useProxy = !!(ossEp && ossAk && ossSk);

            const mime = getMimeType(src);
            const playerId = `vp-${Math.random().toString(36).slice(2, 8)}`;
            const $ = (sel: string) => `document.getElementById('${playerId}').querySelector('${sel}')`;

            let dataAttr: string;
            let onload: string;

            if (useProxy) {
                const rawUrl = decodeHtmlEntities(src);
                const { token, key, iv } = createToken(rawUrl);
                const proxyUrl = `/video-proxy?t=${token}`;
                dataAttr = ` data-key="${key}" data-iv="${iv}" data-mime="${mime}" data-proxy="${proxyUrl}"`;
                // XHR 加载加密视频 → AES 解密 → Blob URL（带进度显示）
                onload = `var ov=${$('.vp-overlay')};` +
                    `ld=document.createElement('div');` +
                    `ld.style.cssText='position:absolute;top:0;left:0;width:100%;height:100%;display:flex;align-items:center;justify-content:center;color:#fff;font-size:14px;background:rgba(0,0,0,0.7);z-index:1;';` +
                    `ld.textContent='加载中... 0%';` +
                    `ov.appendChild(ld);` +
                    `var kb=Uint8Array.from(atob('${key}'),function(c){return c.charCodeAt(0);});` +
                    `var ib=Uint8Array.from(atob('${iv}'),function(c){return c.charCodeAt(0);});` +
                    `var ck=await crypto.subtle.importKey('raw',kb,{name:'AES-CTR'},false,['decrypt']);` +
                    `var eb=await new Promise(function(ok,no){` +
                    `var x=new XMLHttpRequest();` +
                    `x.open('GET','${proxyUrl}',true);` +
                    `x.responseType='arraybuffer';` +
                    `x.timeout=600000;` +
                    `x.onprogress=function(e){if(e.lengthComputable)ld.textContent='加载中... '+Math.round(e.loaded/e.total*100)+'%';};` +
                    `x.onload=function(){if(x.status==200)ok(new Uint8Array(x.response));else no(new Error('HTTP '+x.status));};` +
                    `x.onerror=function(){no(new Error('网络错误'));};` +
                    `x.ontimeout=function(){no(new Error('请求超时'));};` +
                    `x.send();` +
                    `});` +
                    `var db=await crypto.subtle.decrypt({name:'AES-CTR',counter:ib,length:128},ck,eb);` +
                    `var b=new Blob([db],{type:'${mime}'});` +
                    `var u=(window.URL||window.webkitURL).createObjectURL(b);` +
                    `ov.removeChild(ld);` +
                    `v.src=u;v.play();`;
            } else {
                dataAttr = ` data-src="${src}" data-type="${mime}"`;
                onload = `var s=document.createElement('source');` +
                    `s.src=v.dataset.src;s.type=v.dataset.type;v.appendChild(s);v.play();`;
            }

            return [
                `<div class="vp-wrap" id="${playerId}"`,
                ' style="position:relative;max-width:100%;background:#000;line-height:0;border-radius:4px;overflow:hidden;">',
                `<video width="100%" style="display:block;max-width:100%;cursor:pointer;"`,
                ' playsinline disablePictureInPicture oncontextmenu="return false;" preload="none"',
                ` onloadedmetadata="var d=this.duration;${$('.vp-duration')}.textContent=`,
                `Math.floor(d/60)+':'+(Math.floor(d%60)<10?'0':'')+Math.floor(d%60);"`,
                ` onplay="${$('.vp-overlay')}.style.display='none';`,
                `${$('.vp-controls')}.style.opacity='1';${$('.vp-playbtn')}.textContent='⏸';"`,
                ` ontimeupdate="if(this.duration){`,
                `${$('.vp-seek')}.value=Math.floor(this.currentTime/this.duration*1000);`,
                `var t=this.currentTime;`,
                `${$('.vp-time')}.textContent=Math.floor(t/60)+':'+(Math.floor(t%60)<10?'0':'')+Math.floor(t%60);`,
                `}"`,
                ` onpause="${$('.vp-overlay')}.style.display='flex';`,
                `${$('.vp-playbtn')}.textContent='▶';"`,
                ` onended="${$('.vp-overlay')}.style.display='flex';`,
                `${$('.vp-controls')}.style.opacity='0';${$('.vp-playbtn')}.textContent='▶';"`,
                `${dataAttr}`,
                '>',
                '</video>',
                `<div class="vp-overlay" style="position:absolute;top:0;left:0;width:100%;height:100%;`,
                'display:flex;align-items:center;justify-content:center;cursor:pointer;"',
                `onclick="var v=${$('video')};`,
                `if(!v.src){var ld=null;(async()=>{try{${onload}}catch(e){if(ld){var ov2=${$('.vp-overlay')};if(ov2.contains(ld))ov2.removeChild(ld);}alert('加载失败: '+e.message);}})();`,
                `}else{v.play();}event.stopPropagation();">`,
                '<div style="width:64px;height:64px;background:rgba(0,0,0,0.5);border-radius:50%;',
                'display:flex;align-items:center;justify-content:center;">',
                '<svg viewBox="0 0 24 24" width="32" height="32" fill="white"><path d="M8 5v14l11-7z"/></svg>',
                '</div></div>',
                `<div class="vp-controls" style="position:absolute;bottom:0;left:0;width:100%;`,
                'background:linear-gradient(transparent,rgba(0,0,0,0.7));padding:24px 10px 8px;',
                'display:flex;align-items:center;gap:6px;opacity:0;transition:opacity 0.3s;"',
                `onmouseenter="this.style.opacity='1'"`,
                `onmouseleave="var v=${$('video')};if(!v.paused)this.style.opacity='0'"`,
                '>',
                `<button class="vp-playbtn" style="background:none;border:none;color:#fff;font-size:18px;`,
                'cursor:pointer;padding:4px 8px;line-height:1;min-width:36px;"',
                `onclick="var v=${$('video')};v.paused?v.play():v.pause();event.stopPropagation();"`,
                '>▶</button>',
                `<span class="vp-time" style="color:#ddd;font-size:12px;min-width:36px;text-align:center;">0:00</span>`,
                `<input type="range" class="vp-seek" style="flex:1;height:4px;accent-color:#4da3ff;`,
                'cursor:pointer;margin:0 4px;" min="0" max="1000" value="0"',
                `oninput="var v=${$('video')};if(v.duration)v.currentTime=v.duration*this.value/1000;"`,
                `onchange="var v=${$('video')};if(v.duration)v.currentTime=v.duration*this.value/1000;"`,
                '>',
                `<span class="vp-duration" style="color:#ddd;font-size:12px;min-width:36px;text-align:center;">0:00</span>`,
                `<button style="background:none;border:none;color:#fff;font-size:16px;`,
                'cursor:pointer;padding:4px 8px;line-height:1;min-width:36px;"',
                `onclick="var el=document.getElementById('${playerId}');`,
                `document.fullscreenElement?document.exitFullscreen():el.requestFullscreen?`,
                `el.requestFullscreen():el.querySelector('video').webkitRequestFullscreen();`,
                `event.stopPropagation();"`,
                '>⛶</button>',
                '</div>',
                '</div>',
            ].join('');
        },
    };

    ctx.provideModule('richmedia', 'video', videoModule);
    ctx.provideModule('richmedia', 'url', videoModule);

    ctx.on('app/started', () => {
        console.log('[video-protect] 视频防盗链插件已启动');
    });
}
