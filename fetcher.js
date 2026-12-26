'use strict';
/* Fetching a paper straight from its address, with no web page involved.
   If what comes back is a "prove you are a person" page rather than a PDF,
   the small verify window is raised so you can tick the box once, and then
   the next attempt goes through on the same cookies. */
const { net, session } = require('electron');

const PARTITION = 'persist:papers';
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 ' +
           '(KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36';

function looksLikePdf(buf){
  return buf && buf.length > 4 &&
    buf[0] === 0x25 && buf[1] === 0x50 && buf[2] === 0x44 && buf[3] === 0x46;   // %PDF
}
function looksLikeChallenge(buf, type){
  const head = buf.slice(0, 2000).toString('utf8').toLowerCase();
  return /just a moment|cf-browser-verification|challenge-platform|cf_chl|attention required|enable javascript and cookies/.test(head) ||
         (/text\/html/.test(type || '') && /captcha|verify you are human/.test(head));
}

function get(url, referer, depth){
  return new Promise(resolve => {
    if ((depth || 0) > 5) return resolve({ ok: false, reason: 'too many redirects' });
    let req;
    try {
      req = net.request({ method: 'GET', url: url, session: session.fromPartition(PARTITION), useSessionCookies: true });
    } catch(e){ return resolve({ ok: false, reason: e.message }); }
    req.setHeader('User-Agent', UA);
    req.setHeader('Accept', 'application/pdf,application/octet-stream,*/*');
    req.setHeader('Accept-Language', 'en-GB,en;q=0.9');
    if (referer) req.setHeader('Referer', referer);
    const bail = setTimeout(() => { try { req.abort(); } catch(e){} resolve({ ok: false, reason: 'timed out' }); }, 45000);
    req.on('response', res => {
      const status = res.statusCode;
      const type = String(res.headers['content-type'] || '');
      const loc = res.headers['location'];
      if (status >= 300 && status < 400 && loc){
        clearTimeout(bail);
        res.resume();
        const next = Array.isArray(loc) ? loc[0] : loc;
        return resolve(get(new URL(next, url).toString(), referer, (depth || 0) + 1));
      }
      const chunks = [];
      let size = 0;
      res.on('data', c => {
        chunks.push(c);
        size += c.length;
        if (size > 80 * 1024 * 1024){ try { req.abort(); } catch(e){} }
      });
      res.on('end', () => {
        clearTimeout(bail);
        const buf = Buffer.concat(chunks);
        if (looksLikePdf(buf)) return resolve({ ok: true, data: buf, type: 'pdf' });
        // a check comes back as 403 or 503 with its own page, so look at the body first
        if (looksLikeChallenge(buf, type) || status === 503 || status === 429)
          return resolve({ ok: false, reason: 'challenge' });
        if (status === 404 || status === 410) return resolve({ ok: false, reason: 'missing' });
        if (status >= 400) return resolve({ ok: false, reason: 'the site said ' + status });
        // a paper is a PDF. anything else the mirror hands back, usually its own
        // error page, means that paper was never published
        if (/text\/html/.test(type)) return resolve({ ok: false, reason: 'missing' });
        if (/text\/plain/.test(type) && buf.length > 200) return resolve({ ok: true, data: buf, type: 'text' });
        if (buf.length < 4000) return resolve({ ok: false, reason: 'missing' });
        resolve({ ok: false, reason: 'that was not a PDF' });
      });
    });
    req.on('error', e => { clearTimeout(bail); resolve({ ok: false, reason: e.message }); });
    req.end();
  });
}

module.exports = { get, looksLikePdf };
