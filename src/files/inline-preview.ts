/**
 * HTML opened from a chat card.
 *
 * The page is a sandboxed iframe, so the app stylesheet does not apply inside
 * it. The opaque origin also cannot use the app's Inter files. A document that
 * names no font (or only Inter) otherwise falls back to a heavy serif, and a
 * weight of 600 snaps to the bold face. A zero-specificity base restores a
 * system UI stack at weight 400; rules the document sets itself still win.
 * Wide tables scroll in their own box: a whole number of columns fill the
 * frame, the first column stays put, and a fade marks the side that has more.
 */

export const DOCUMENT_BASE_CSS = [
  ':where(html){color-scheme:light dark;font-family:ui-sans-serif,system-ui,-apple-system,"Segoe UI",Roboto,"Helvetica Neue","Noto Sans","Liberation Sans",Arial,sans-serif;font-weight:400;line-height:1.5;letter-spacing:normal;font-synthesis:weight style}',
  ":where(h1,h2,h3,h4,h5,h6,th,strong,b){font-weight:700}",
  ":where(h1,h2,h3,h4,h5,h6){line-height:1.25}",
  ":where(p,li,blockquote){max-width:68ch}",
].join("");

export const INLINE_PREVIEW_CSS = [
  "html,body{height:auto!important;min-height:0!important;max-height:none!important;max-width:100%}",
  ".hermes-table-frame{position:relative;display:block;width:100%;max-width:100%;min-width:0;margin:0}",
  '.hermes-table-frame::before,.hermes-table-frame::after{content:"";position:absolute;top:0;bottom:12px;width:28px;pointer-events:none;opacity:0;z-index:3}',
  ".hermes-table-frame::before{left:0;background:linear-gradient(to right,var(--hermes-fade,transparent),transparent)}",
  ".hermes-table-frame::after{right:0;background:linear-gradient(to left,var(--hermes-fade,transparent),transparent)}",
  ".hermes-table-frame[data-overflow=start]::before,.hermes-table-frame[data-overflow=both]::before,.hermes-table-frame[data-overflow=end]::after,.hermes-table-frame[data-overflow=both]::after{opacity:1}",
  ".hermes-table-scroll{display:block;width:100%;max-width:100%;min-width:0;overflow-x:auto;overflow-y:hidden;overscroll-behavior-x:contain;scroll-snap-type:x mandatory;scrollbar-width:thin;scrollbar-color:rgba(120,120,128,.7) transparent}",
  ".hermes-table-scroll table{width:max-content!important;min-width:100%!important;max-width:none!important;border-collapse:separate!important;border-spacing:0!important}",
  ".hermes-table-scroll th,.hermes-table-scroll td{vertical-align:top;scroll-snap-align:start;box-sizing:border-box;padding:0}",
  ".hermes-table-scroll .hermes-cell{box-sizing:border-box;width:var(--hermes-col,11rem);min-width:var(--hermes-col,11rem);max-width:var(--hermes-col,11rem);white-space:normal;overflow-wrap:break-word;word-break:normal}",
  ".hermes-table-scroll tr>:first-child{position:sticky;left:0;z-index:2}",
].join("");

export interface PreviewSummary {
  title: string;
  excerpt: string;
}

const ENTITIES: Record<string, string> = {
  amp: "&",
  lt: "<",
  gt: ">",
  quot: '"',
  apos: "'",
  nbsp: " ",
};

export function decodeEntities(text: string): string {
  return text.replace(/&(#x?[0-9a-f]+|[a-z]+);/gi, (all, body: string) => {
    if (body[0] === "#") {
      const hex = body[1] === "x" || body[1] === "X";
      const code = Number.parseInt(body.slice(hex ? 2 : 1), hex ? 16 : 10);
      if (!Number.isFinite(code) || code < 0 || code > 0x10ffff) return all;
      return String.fromCodePoint(code);
    }
    return ENTITIES[body.toLowerCase()] ?? all;
  });
}

function plain(value: string): string {
  return decodeEntities(value.replace(/<[^>]+>/g, " "))
    .replace(/\s+/g, " ")
    .trim();
}

/** Title and a short excerpt for the preview bar. Scripts and styles stay out. */
export function previewSummary(html: string, fallbackName: string): PreviewSummary {
  const stripped = html
    .replace(/<script\b[^>]*>[\s\S]*?<\/script\b[^>]*>/gi, " ")
    .replace(/<style\b[^>]*>[\s\S]*?<\/style\b[^>]*>/gi, " ")
    .replace(/<noscript\b[^>]*>[\s\S]*?<\/noscript\b[^>]*>/gi, " ");
  const titleTag = /<title\b[^>]*>([\s\S]*?)<\/title>/i.exec(stripped);
  const heading = /<h1\b[^>]*>([\s\S]*?)<\/h1>/i.exec(stripped);
  const title = plain(titleTag?.[1] || heading?.[1] || "") || fallbackName;
  const body = /<body\b[^>]*>([\s\S]*?)<\/body>/i.exec(stripped);
  const prose = (body?.[1] ?? stripped).replace(/<table\b[\s\S]*?<\/table>/gi, " ");
  let excerpt = plain(prose);
  if (excerpt.startsWith(title)) excerpt = excerpt.slice(title.length).trim();
  if (excerpt.length > 280) excerpt = `${excerpt.slice(0, 279).trimEnd()}…`;
  return { title, excerpt };
}

/**
 * Unwraps nested vertical scroll boxes and lets wide tables scroll sideways
 * inside the opened page. Runs once, so a `100vh` section cannot grow the
 * frame forever.
 */
export function measureScript(token: string): string {
  const tokenJson = scriptJson(token);
  const cssJson = scriptJson(INLINE_PREVIEW_CSS);
  return `<script>(function(){var token=${tokenJson};var css=${cssJson};var fitted=false;function paint(color){if(!color||color==="transparent"||color==="rgba(0, 0, 0, 0)")return "";return color;}function behind(el){for(var node=el;node;node=node.parentElement){var bg=paint(getComputedStyle(node).backgroundColor);if(bg)return bg;}return "#fff";}function overflow(node){var max=node.scrollWidth-node.clientWidth;if(max<=2)return "none";var start=node.scrollLeft>2;var end=max-node.scrollLeft>2;if(start&&end)return "both";if(start)return "start";if(end)return "end";return "none";}function sizeFrame(frame){var scroller=frame.querySelector(".hermes-table-scroll");if(!scroller)return;var header=scroller.querySelector("tr");var count=header?header.children.length:1;var width=scroller.clientWidth||0;var fit=Math.max(1,Math.min(count,Math.floor(width/148)||1));var peek=fit<count?28:0;var col=Math.max(96,Math.floor((width-peek-fit)/fit));if(width>0)frame.style.setProperty("--hermes-col",col+"px");frame.setAttribute("data-overflow",overflow(scroller));}function constrain(el){for(var node=el.parentElement;node&&node!==document.documentElement;node=node.parentElement){node.style.setProperty("min-width","0","important");node.style.setProperty("max-width","100%","important");}}function sizeAll(){var frames=document.querySelectorAll(".hermes-table-frame");for(var i=0;i<frames.length;i++)sizeFrame(frames[i]);}function fit(){if(fitted||!document.body)return;fitted=true;var nodes=document.body.getElementsByTagName("*");var list=[];for(var i=0;i<nodes.length&&i<3000;i++)list.push(nodes[i]);for(var pass=0;pass<3;pass++){for(var j=0;j<list.length;j++){var el=list[j];if(!el||(el.classList&&(el.classList.contains("hermes-table-scroll")||el.classList.contains("hermes-table-frame"))))continue;var cs;try{cs=getComputedStyle(el);}catch(e){continue;}var vh=window.innerHeight||0;if(vh>0&&parseFloat(cs.minHeight)>=vh-2)el.style.setProperty("min-height","0px","important");var oy=cs.overflowY;if((oy==="auto"||oy==="scroll"||oy==="hidden")&&el.scrollHeight>el.clientHeight+8){el.style.setProperty("height","auto","important");el.style.setProperty("max-height","none","important");el.style.setProperty("overflow-y","visible","important");}}}for(var t=0;t<list.length;t++){var table=list[t];if(!table||table.tagName!=="TABLE")continue;var parent=table.parentElement;if(parent&&parent.classList.contains("hermes-table-scroll"))continue;var frame=document.createElement("div");frame.className="hermes-table-frame";var wrap=document.createElement("div");wrap.className="hermes-table-scroll";table.parentNode.insertBefore(frame,table);frame.appendChild(wrap);wrap.appendChild(table);frame.style.setProperty("--hermes-fade",behind(frame));var cells=table.querySelectorAll("th,td");for(var c=0;c<cells.length&&c<500;c++){var cell=cells[c];if(cell.querySelector(".hermes-cell"))continue;var cellStyle=getComputedStyle(cell);var box=document.createElement("div");box.className="hermes-cell";var padTop=parseFloat(cellStyle.paddingTop)||0;var padRight=parseFloat(cellStyle.paddingRight)||0;var padBottom=parseFloat(cellStyle.paddingBottom)||0;var padLeft=parseFloat(cellStyle.paddingLeft)||0;if(padTop+padRight+padBottom+padLeft<1){padTop=6;padRight=8;padBottom=6;padLeft=8;}box.style.padding=padTop+"px "+padRight+"px "+padBottom+"px "+padLeft+"px";while(cell.firstChild)box.appendChild(cell.firstChild);cell.appendChild(box);if(cell.cellIndex===0){var bg=paint(cellStyle.backgroundColor)||behind(cell);cell.style.background=bg;}}constrain(frame);(function(frame,wrap){wrap.addEventListener("scroll",function(){sizeFrame(frame);},{passive:true});})(frame,wrap);}var style=document.createElement("style");style.setAttribute("data-hermes-fit","");style.textContent=css;(document.head||document.documentElement).appendChild(style);if((window.innerWidth||0)>800&&document.body&&!document.querySelector("[data-hermes-scroll-end]")){var end=document.createElement("div");end.setAttribute("data-hermes-scroll-end","");end.style.height="128px";document.body.appendChild(end);}document.documentElement.dataset.hermesFit=token;sizeAll();requestAnimationFrame(function(){requestAnimationFrame(sizeAll);});}if(document.readyState==="loading")document.addEventListener("DOMContentLoaded",fit);else fit();window.addEventListener("load",sizeAll);window.addEventListener("resize",sizeAll);})();</script>`;
}

/**
 * JSON for a value placed inside an inline `<script>`. `<`, `>` and `&` become
 * `\u` escapes so the value cannot close the element or open a comment, and
 * U+2028/U+2029 are escaped for older JavaScript parsers. The string still
 * parses to the same value.
 */
export function scriptJson(value: string): string {
  return JSON.stringify(value).replace(/[<>&\u2028\u2029]/g, (ch) => {
    return `\\u${ch.charCodeAt(0).toString(16).padStart(4, "0")}`;
  });
}

function injectAtHeadStart(html: string, snippet: string): string {
  if (/<head\b/i.test(html)) return html.replace(/<head\b[^>]*>/i, (tag) => `${tag}${snippet}`);
  if (/<html\b/i.test(html))
    return html.replace(/<html\b[^>]*>/i, (tag) => `${tag}<head>${snippet}</head>`);
  return `<!doctype html><html><head>${snippet}</head><body>${html}</body></html>`;
}

export function withMeasure(srcdoc: string, token: string): string {
  const styled = injectAtHeadStart(srcdoc, `<style data-hermes-base>${DOCUMENT_BASE_CSS}</style>`);
  const script = measureScript(token);
  const at = styled.lastIndexOf("</body>");
  if (at >= 0) return `${styled.slice(0, at)}${script}${styled.slice(at)}`;
  return `${styled}${script}`;
}
