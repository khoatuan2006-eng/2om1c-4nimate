// Contact-sheet helper shared by stage 4 (Tier-1 fast boards) and stage 5 (Tier-2 QA boards).
import sharp from 'sharp';

const escapeXml=text=>String(text).replace(/[<>&"']/g,c=>({'<':'&lt;','>':'&gt;','&':'&amp;','"':'&quot;',"'":'&apos;'}[c]));

/**
 * items: [{buffer: Buffer (any sharp-readable image), label?: string}]
 * Returns a Buffer. JPEG by default (small, high quality); pass format:'png' for lossless review boards.
 */
export async function contactSheet(items,{cols=3,thumbWidth=640,thumbHeight=360,gap=10,format='jpeg',quality=90,background='#0b0f19'}={}){
  if(!items.length)throw Error('contactSheet cần ít nhất một ảnh');
  const columns=Math.min(cols,items.length),rows=Math.ceil(items.length/columns),labelH=26;
  const cellW=thumbWidth,cellH=thumbHeight+labelH;
  const width=columns*cellW+(columns+1)*gap,height=rows*cellH+(rows+1)*gap;
  const composites=[];
  for(const [index,item] of items.entries()){
    const x=gap+(index%columns)*(cellW+gap),y=gap+Math.floor(index/columns)*(cellH+gap);
    const thumb=await sharp(item.buffer).resize({width:thumbWidth,height:thumbHeight,fit:'contain',background}).png().toBuffer();
    composites.push({input:thumb,left:x,top:y});
    if(item.label){
      const svg=`<svg xmlns="http://www.w3.org/2000/svg" width="${cellW}" height="${labelH}"><rect width="100%" height="100%" fill="#111827"/><text x="8" y="18" font-family="Arial, Helvetica, sans-serif" font-size="15" fill="#e5e7eb">${escapeXml(item.label)}</text></svg>`;
      composites.push({input:Buffer.from(svg),left:x,top:y+thumbHeight});
    }
  }
  const base=sharp({create:{width,height,channels:3,background}}).composite(composites);
  return format==='png'?base.png().toBuffer():base.jpeg({quality,mozjpeg:true}).toBuffer();
}
