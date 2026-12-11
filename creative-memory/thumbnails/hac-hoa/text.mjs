// Ghép chữ viền dày (Baloo 2) lên ảnh nền bằng trình duyệt headless.
import {createRequire} from 'node:module';
const {chromium} = createRequire('D:/Doyin/story_workflow_ui/package.json')('playwright');
const [art, out, top = 'NARUTO HẮC HÓA', bot = 'PHẢN BỘI LÀNG LÁ'] = process.argv.slice(2);
const font = 'file:///D:/Doyin/story_workflow_ui/visual-editor/fonts/baloo2-variable.ttf';
const html = `<html><head><style>
@font-face{font-family:B;src:url('${font}');font-weight:400 800}
body{margin:0;width:1920px;height:1080px;background:url('file:///${art}') center/cover;font-family:B;overflow:hidden;position:relative}
.t{position:absolute;left:0;right:0;text-align:center;font-weight:800;line-height:1;letter-spacing:2px;paint-order:stroke fill;transform:rotate(-3deg)}
#a{top:18px;font-size:170px;color:#fff;-webkit-text-stroke:22px #c1121f;filter:drop-shadow(0 10px 0 #000) drop-shadow(0 0 18px #000)}
#b{bottom:26px;font-size:150px;color:#ffd60a;-webkit-text-stroke:20px #111;filter:drop-shadow(0 8px 0 #7a0000) drop-shadow(0 0 22px #000)}
</style></head><body><div class=t id=a>${top}</div><div class=t id=b>${bot}</div></body></html>`;
const b = await chromium.launch(); const p = await b.newPage({viewport: {width: 1920, height: 1080}});
const fs = await import('node:fs'); const hp = 'D:/Doyin/creative-memory/thumbnails/hac-hoa/_text.html'; fs.writeFileSync(hp, html); await p.goto('file:///' + hp, {waitUntil: 'load'}); await p.evaluate(() => document.fonts.ready);
await p.screenshot({path: out, type: 'jpeg', quality: 92}); await b.close(); console.log('ok', out);
