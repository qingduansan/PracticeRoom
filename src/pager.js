/* ===================================================================
 * 曲目列表的分页 + 首字母索引（即兴曲库、演奏曲库共用）
 *  SRPager.make({ items, keyOf(item)->排序用字符串, pageSize, renderItem(item)->元素, onState })
 *  首字母取排序字段的第一个字母（去掉 The / A / An 前缀、去掉重音）；数字归入 “#”，其他文字归入 “其他”
 * =================================================================== */
const SRPager = (function () {
  'use strict';
  const h = (html) => { const d = document.createElement('div'); d.innerHTML = html.trim(); return d.firstElementChild; };
  const LETTERS = '#ABCDEFGHIJKLMNOPQRSTUVWXYZ'.split('').concat(['其他']);
  function initialOf(s) {
    let t = String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').trim().replace(/^[^A-Za-z0-9一-鿿]+/, '');
    t = t.replace(/^(the|a|an|le|la|les|el|los|las|il|der|die|das)\s+/i, '');
    const c = t.charAt(0).toUpperCase();
    if (/[A-Z]/.test(c)) return c;
    if (/[0-9]/.test(c)) return '#';
    return '其他';
  }
  /* 排序键：与首字母规则一致（去掉开头标点、冠词与重音） */
  function sortKey(s) { return String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').trim().replace(/^[^A-Za-z0-9一-鿿]+/, '').replace(/^(the|a|an|le|la|les|el|los|las|il|der|die|das)\s+/i, '').toLowerCase(); }
  /* state: { page, letter } —— 由调用方保存，便于返回列表时保持位置 */
  function render(container, opts) {
    const st = opts.state || { page: 0, letter: '' };
    const all = opts.items;
    const counts = {}; all.forEach((x) => { const L = initialOf(opts.keyOf(x)); counts[L] = (counts[L] || 0) + 1; });
    const list = st.letter ? all.filter((x) => initialOf(opts.keyOf(x)) === st.letter) : all;
    const size = opts.pageSize || 100;
    const pages = Math.max(1, Math.ceil(list.length / size));
    if (st.page >= pages) st.page = pages - 1;
    if (st.page < 0) st.page = 0;
    container.innerHTML = '';
    // 首字母栏
    if (opts.showIndex !== false && all.length > size) {
      const bar = h('<div class="azbar"></div>');
      const mk = (L, label, n) => { const b = h(`<span class="az ${st.letter === L ? 'sel' : ''} ${n ? '' : 'dis'}" title="${n || 0} 首">${label}</span>`); if (n || L === '') b.onclick = () => { st.letter = L; st.page = 0; render(container, opts); if (opts.onState) opts.onState(st); }; bar.appendChild(b); };
      mk('', '全部', all.length);
      LETTERS.forEach((L) => mk(L, L, counts[L] || 0));
      container.appendChild(bar);
    }
    // 表头
    if (opts.header) container.appendChild(opts.header());
    const frag = document.createDocumentFragment();
    list.slice(st.page * size, st.page * size + size).forEach((x) => frag.appendChild(opts.renderItem(x)));
    container.appendChild(frag);
    // 翻页
    const pg = h(`<div class="pager"><button class="btn" data-a="first">«</button><button class="btn" data-a="prev">‹ 上一页</button><span class="pinfo"></span><button class="btn" data-a="next">下一页 ›</button><button class="btn" data-a="last">»</button></div>`);
    pg.querySelector('.pinfo').textContent = list.length ? `第 ${st.page + 1} / ${pages} 页 · 共 ${list.length} 首${st.letter ? `（${st.letter}）` : ''}` : '没有符合条件的曲目';
    const go = (p) => { st.page = Math.max(0, Math.min(pages - 1, p)); render(container, opts); if (opts.onState) opts.onState(st); const top = container.getBoundingClientRect().top; if (top < 0) window.scrollBy({ top: top - 80 }); };
    pg.querySelectorAll('button').forEach((b) => {
      const a = b.dataset.a;
      b.disabled = (a === 'first' || a === 'prev') ? st.page === 0 : st.page >= pages - 1;
      b.onclick = () => go(a === 'first' ? 0 : a === 'prev' ? st.page - 1 : a === 'next' ? st.page + 1 : pages - 1);
    });
    container.appendChild(pg);
    return { go, pages, st };
  }
  return { render, initialOf, sortKey };
})();
