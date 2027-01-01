'use strict'

// `node --test runtime/test/`: the tree the render layer draws and the
// runtime against a stand-in for the Mini Program's APIs.

const test = require('node:test')
const assert = require('node:assert/strict')
const { Tree, ROOT_ID, isCssMaskSafeUrl, cssUrl, tintMaskStyle } = require('../nsh/tree.js')

test('inserts build the tree and send the root children whole', () => {
  const tree = new Tree()
  const data = tree.apply([
    ['c', 2, 'view'],
    ['c', 4, 'text'],
    ['i', 2, 4, null],
    ['i', ROOT_ID, 2, null],
    ['f', 2, 0, 0, 100, 40],
    ['t', 4, { styles: [''], runs: [['Hi', 0, 0, 17, 0]] }],
  ])
  assert.deepEqual(Object.keys(data), ['root.c'])
  assert.equal(data['root.c'][0].id, 2)
  assert.deepEqual(data['root.c'][0].f, [0, 0, 100, 40])
  assert.equal(data['root.c'][0].c[0].t.runs[0][0], 'Hi')
})

test('later changes are sent by path', () => {
  const tree = new Tree()
  tree.apply([
    ['c', 2, 'view'],
    ['c', 4, 'view'],
    ['c', 6, 'text'],
    ['i', ROOT_ID, 2, null],
    ['i', 2, 4, null],
    ['i', 2, 6, null],
  ])
  const data = tree.apply([
    ['t', 6, { styles: [''], runs: [['Count 1', 0, 0, 17, 0]] }],
    ['e', 4, 1],
  ])
  assert.deepEqual(data, {
    'root.c[0].c[1].t': { styles: [''], runs: [['Count 1', 0, 0, 17, 0]] },
    'root.c[0].c[0].p': true,
    'root.c[0].c[0].io': false,
    'root.c[0].c[0].lp': false,
  })
})

test('insert below a sibling, move, remove and delete', () => {
  const tree = new Tree()
  tree.apply([
    ['c', 2, 'view'],
    ['c', 4, 'view'],
    ['c', 6, 'view'],
    ['i', ROOT_ID, 2, null],
    ['i', ROOT_ID, 4, null],
    ['i', ROOT_ID, 6, 4],
  ])
  assert.deepEqual(tree.root.c.map((n) => n.id), [2, 6, 4])
  // A move: the child leaves its place.
  tree.apply([['i', ROOT_ID, 2, null]])
  assert.deepEqual(tree.root.c.map((n) => n.id), [6, 4, 2])
  const data = tree.apply([['r', 6], ['d', 4]])
  assert.deepEqual(data['root.c'].map((n) => n.id), [2])
  assert.equal(tree.path(6), null)
  // A detached node's changes are kept for when it is inserted again.
  assert.deepEqual(tree.apply([['s', 6, 'opacity:0.5;']]), {})
  const back = tree.apply([['i', 2, 6, null]])
  assert.equal(back['root.c[0].c'][0].s, 'opacity:0.5;')
})

test('a parent sent whole covers its descendants changes', () => {
  const tree = new Tree()
  tree.apply([
    ['c', 2, 'view'],
    ['c', 4, 'view'],
    ['i', ROOT_ID, 2, null],
    ['i', 2, 4, null],
  ])
  const data = tree.apply([
    ['c', 6, 'view'],
    ['i', 2, 6, null],
    ['s', 4, 'background-color:rgb(0,0,0);'],
  ])
  assert.deepEqual(Object.keys(data), ['root.c[0].c'])
})

test('modals are drawn over the top page, not in the view that holds them', () => {
  const tree = new Tree()
  tree.apply([
    ['c', 2, 'view'],
    ['i', ROOT_ID, 2, null],
    ['c', 4, 'modal'],
    ['i', 2, 4, null],
    ['c', 6, 'text'],
    ['i', 4, 6, null],
  ])
  assert.deepEqual(tree.nodes.get(2).c, [])
  assert.deepEqual(tree.overlays().map((n) => n.id), [4])

  tree.add([['f', 6, 0, 0, 10, 10]])
  const changed = tree.take()
  assert.equal(changed.overlays, true)
  assert.equal(changed.pages.size, 0)

  tree.add([['r', 4]])
  assert.equal(tree.take().overlays, true)
  assert.deepEqual(tree.overlays(), [])
})

test('scrolling to an offset set before still scrolls', () => {
  const tree = new Tree()
  tree.apply([['c', 2, 'scroll'], ['i', ROOT_ID, 2, null], ['st', 2, 0, 100, false]])
  assert.deepEqual(tree.nodes.get(2).so, [0, 100, false])
  tree.scrolled(2, 0, 40)
  tree.apply([['st', 2, 0, 100, false]])
  assert.notDeepEqual(tree.nodes.get(2).so, [0, 100, false])
  tree.apply([['sb', 2, 0, 10]])
  assert.equal(Math.round(tree.nodes.get(2).so[1]), 110)
})

test('video props are stored on video nodes', () => {
  const tree = new Tree()
  const patch = tree.apply([
    ['c', 2, 'video'],
    ['i', ROOT_ID, 2, null],
    ['vd', 2, { src: 'https://example.com/v.mp4', autoplay: true, controls: true, fit: 'contain' }],
  ])
  assert.equal(patch['root.c'][0].k, 'video')
  assert.equal(patch['root.c'][0].vd.src, 'https://example.com/v.mp4')
})

test('isCssMaskSafeUrl allows data and remote HTTP(S) URLs and rejects local WeChat paths', () => {
  assert.equal(isCssMaskSafeUrl('data:image/svg+xml;base64,PHN2Zy8+'), true)
  assert.equal(isCssMaskSafeUrl('data:image/svg+xml,<svg/>'), true)
  assert.equal(isCssMaskSafeUrl('https://cdn.example.com/icon.svg'), true)
  assert.equal(isCssMaskSafeUrl('http://cdn.example.com/icon.png'), true)
  assert.equal(isCssMaskSafeUrl('http://usr.example.com/icon.png'), true)
  assert.equal(isCssMaskSafeUrl('http://tmp.example.com/icon.png'), true)

  // Local package paths and WeChat sandbox/pseudo-HTTP schemes must not go raw into CSS url().
  for (const local of [
    '/assets/icon.svg',
    'assets/icon.svg',
    './assets/icon.svg',
    'wxfile://usr/nsh-img/a.svg',
    'wxfile://tmp_123.png',
    'wxfile://buffer-1',
    'bdfile://tmp/a.png',
    'wxblob://abc',
    'http://usr/nsh-img/a.svg',
    'http://usr',
    'http://tmp/photo.png',
    'http://store/icon.svg',
    'http://127.0.0.1/assets/icon.svg',
    'http://127.0.0.1:8080/icon.svg',
    'http://localhost/icon.svg',
    'data:image/svg+xml;nsh-key=abc123',
    '',
    null,
  ]) {
    assert.equal(isCssMaskSafeUrl(local), false, `expected ${JSON.stringify(local)} to be rejected`)
  }
})

test('cssUrl safely escapes quotes, backslashes, and control characters', () => {
  assert.equal(
    cssUrl('data:image/svg+xml,<svg fill="currentColor">\n\\)</svg>'),
    'url("data:image/svg+xml,<svg fill=\\"currentColor\\">\\a \\\\)</svg>")',
  )
  assert.equal(
    tintMaskStyle({ src: 'https://cdn.example.com/i.png', mode: 'aspectFit' }),
    '-webkit-mask-image:url("https://cdn.example.com/i.png");-webkit-mask-size:contain;mask-image:url("https://cdn.example.com/i.png");mask-size:contain;',
  )
  assert.equal(
    tintMaskStyle({ src: 'https://cdn.example.com/i.png', mode: 'scaleToFill' }),
    '-webkit-mask-image:url("https://cdn.example.com/i.png");-webkit-mask-size:100% 100%;mask-image:url("https://cdn.example.com/i.png");mask-size:100% 100%;',
  )
  assert.equal(
    tintMaskStyle({ src: 'https://cdn.example.com/i.png', mode: 'center' }),
    '-webkit-mask-image:url("https://cdn.example.com/i.png");-webkit-mask-size:auto;mask-image:url("https://cdn.example.com/i.png");mask-size:auto;',
  )
  assert.equal(
    tintMaskStyle({ src: 'https://cdn.example.com/i.png', mode: 'aspectFill' }),
    '-webkit-mask-image:url("https://cdn.example.com/i.png");-webkit-mask-size:cover;mask-image:url("https://cdn.example.com/i.png");mask-size:cover;',
  )
  // Without a resolver (or when a resolver returns null or an unsafe path), local paths fall back cleanly.
  assert.equal(tintMaskStyle({ src: '/assets/i.png', mode: 'aspectFit' }), null)
  assert.equal(tintMaskStyle({ src: 'wxfile://usr/i.svg', mode: 'aspectFit' }), null)
  assert.equal(tintMaskStyle({ src: 'http://usr/nsh-img/i.svg', mode: 'aspectFit' }), null)
  assert.equal(tintMaskStyle({ src: 'http://tmp/i.png', mode: 'aspectFit' }), null)
  assert.equal(
    tintMaskStyle({ src: '/assets/i.png', mode: 'aspectFit' }, () => '/assets/i.png'),
    null,
  )
  assert.equal(
    tintMaskStyle(
      { src: '/assets/i.png', mode: 'aspectFit' },
      () => 'data:image/png;base64,AA==',
    ),
    '-webkit-mask-image:url("data:image/png;base64,AA==");-webkit-mask-size:contain;mask-image:url("data:image/png;base64,AA==");mask-size:contain;',
  )
  assert.equal(tintMaskStyle(null), null)
  assert.equal(tintMaskStyle({ src: '', mode: 'aspectFill' }), null)
})

test('image tintColor splits tc and tm, skips mask work on recolor, and falls back to plain image', () => {
  const resolvedMap = new Map([
    ['/assets/check.svg', 'data:image/svg+xml;base64,PHN2Zy8+'],
    ['/assets/logo.png', 'data:image/png;base64,iVBORw0K'],
  ])
  let resolveCalls = 0
  const tree = new Tree({
    resolveMask: (src) => {
      resolveCalls++
      return isCssMaskSafeUrl(src) ? src : resolvedMap.get(src) || null
    },
  })
  // Order 1: `s` with tint arrives before `im`.
  const first = tree.apply([
    ['c', 2, 'image'],
    ['i', ROOT_ID, 2, null],
    ['s', 2, 'border-radius:8px;', 'rgb(248,251,249)'],
    ['im', 2, 'data:image/svg+xml;base64,PHN2Zy8+', 'aspectFill'],
  ])
  const img = first['root.c'][0]
  assert.equal(img.s, 'border-radius:8px;')
  assert.equal(img.tc, 'rgb(248,251,249)')
  assert.equal(
    img.tm,
    '-webkit-mask-image:url("data:image/svg+xml;base64,PHN2Zy8+");-webkit-mask-size:cover;mask-image:url("data:image/svg+xml;base64,PHN2Zy8+");mask-size:cover;',
  )

  // Updating image source/mode while tinted updates `tm` without re-touching unchanged `tc`.
  const srcChanged = tree.apply([['im', 2, '/assets/check.svg', 'aspectFit']])
  assert.equal(
    srcChanged['root.c[0].tm'],
    '-webkit-mask-image:url("data:image/svg+xml;base64,PHN2Zy8+");-webkit-mask-size:contain;mask-image:url("data:image/svg+xml;base64,PHN2Zy8+");mask-size:contain;',
  )
  assert.equal('root.c[0].tc' in srcChanged, false)
  assert.equal(tree.nodes.get(2).tc, 'rgb(248,251,249)')
  assert.equal(tree.nodes.get(2).im.src, '/assets/check.svg')

  // Updating tint color sends only `tc` (not `tm`) and does not re-invoke `resolveMask`.
  const callsBeforeRecolor = resolveCalls
  const recolored = tree.apply([['s', 2, 'border-radius:8px;', 'rgba(255,255,255,0.5)']])
  assert.deepEqual(recolored, {
    'root.c[0].s': 'border-radius:8px;',
    'root.c[0].tc': 'rgba(255,255,255,0.5)',
  })
  assert.equal('root.c[0].tm' in recolored, false)
  assert.equal(resolveCalls, callsBeforeRecolor)

  // Style update with the same tint color touches neither `tc` nor `tm` and skips `resolveMask`.
  const sameTint = tree.apply([['s', 2, 'border-radius:8px;opacity:0.9;', 'rgba(255,255,255,0.5)']])
  assert.deepEqual(sameTint, { 'root.c[0].s': 'border-radius:8px;opacity:0.9;' })
  assert.equal(resolveCalls, callsBeforeRecolor)

  // Switching to an unresolvable local file clears both `tm` and `tc` so plain `<image>` renders.
  const fallback = tree.apply([['im', 2, '/assets/unreadable.svg', 'aspectFit']])
  assert.equal(fallback['root.c[0].tm'], null)
  assert.equal(fallback['root.c[0].tc'], null)
  assert.equal(tree.nodes.get(2).im.src, '/assets/unreadable.svg')

  // Recoloring while in fallback leaves `tc` unset/null and skips `resolveMask`, remembering the new tint.
  const callsInFallback = resolveCalls
  const fallbackRecolor = tree.apply([['s', 2, 'border-radius:8px;', 'rgb(10,20,30)']])
  assert.deepEqual(fallbackRecolor, { 'root.c[0].s': 'border-radius:8px;' })
  assert.equal(resolveCalls, callsInFallback)
  assert.equal(tree.nodes.get(2).tc, null)

  // Switching back to a resolvable asset restores both `tm` and the updated `tc`.
  const recovered = tree.apply([['im', 2, '/assets/check.svg', 'aspectFit']])
  assert.ok(recovered['root.c[0].tm'])
  assert.equal(recovered['root.c[0].tc'], 'rgb(10,20,30)')

  // Clearing tint clears both `tm` and `tc`.
  const cleared = tree.apply([['s', 2, 'border-radius:8px;']])
  assert.equal(cleared['root.c[0].tm'], null)
  assert.equal(cleared['root.c[0].tc'], null)
  // Subsequent untinted style updates emit no `tm` or `tc` fields.
  const untinted = tree.apply([['s', 2, 'opacity:0.8;']])
  assert.deepEqual(untinted, { 'root.c[0].s': 'opacity:0.8;' })

  // Order 2: `im` arrives before `s` with tint, and clearing `im` clears both `tm` and `tc`.
  tree.apply([
    ['c', 3, 'image'],
    ['i', ROOT_ID, 3, null],
    ['im', 3, '/assets/logo.png', 'scaleToFill'],
  ])
  assert.equal(tree.nodes.get(3).tm, undefined)
  assert.equal(tree.nodes.get(3).tc, undefined)
  const applied = tree.apply([['s', 3, '', 'rgb(1,2,3)']])
  assert.equal(
    applied['root.c[1].tm'],
    '-webkit-mask-image:url("data:image/png;base64,iVBORw0K");-webkit-mask-size:100% 100%;mask-image:url("data:image/png;base64,iVBORw0K");mask-size:100% 100%;',
  )
  assert.equal(applied['root.c[1].tc'], 'rgb(1,2,3)')
  const noSrc = tree.apply([['im', 3, null, 'aspectFill']])
  assert.equal(noSrc['root.c[1].tm'], null)
  assert.equal(noSrc['root.c[1].tc'], null)
  // Clearing tint after `im` was already cleared emits no redundant `tm`/`tc` keys.
  const clearAfterNoSrc = tree.apply([['s', 3, 'opacity:1;']])
  assert.deepEqual(clearAfterNoSrc, { 'root.c[1].s': 'opacity:1;' })

  // `s` op with explicit `null` tint slot (e.g. followed by another trailing field) behaves as untinted.
  const nullSlot = tree.apply([['s', 3, 'opacity:0.7;', null, '1px solid red']])
  assert.deepEqual(nullSlot, { 'root.c[1].s': 'opacity:0.7;' })
  assert.equal(tree.tints.has(3), false)

  // Zero-arg Tree leaves local paths untinted (`tm`/`tc` untouched) while keeping remote/data URLs tinted.
  const plainTree = new Tree()
  plainTree.apply([
    ['c', 2, 'image'],
    ['i', ROOT_ID, 2, null],
    ['s', 2, '', 'rgb(255,255,255)'],
    ['im', 2, '/assets/local.svg', 'aspectFit'],
  ])
  assert.equal(plainTree.nodes.get(2).tm, undefined)
  assert.equal(plainTree.nodes.get(2).tc, undefined)
  const remotePatch = plainTree.apply([['im', 2, 'https://cdn.example.com/icon.svg', 'aspectFit']])
  assert.match(remotePatch['root.c[0].tm'], /url\("https:\/\/cdn\.example\.com\/icon\.svg"\)/)
  assert.equal(remotePatch['root.c[0].tc'], 'rgb(255,255,255)')

  // `d` deletes stored tint state for deleted image nodes.
  tree.apply([['s', 3, '', 'rgb(4,5,6)']])
  assert.equal(tree.tints.has(3), true)
  tree.apply([['d', 3]])
  assert.equal(tree.tints.has(3), false)
})

test('untinted views/images and non-image views with tint leave tints empty and emit no tc/tm', () => {
  const tree = new Tree()
  tree.apply([
    ['c', 2, 'view'],
    ['c', 3, 'image'],
    ['i', ROOT_ID, 2, null],
    ['i', ROOT_ID, 3, null],
  ])
  const viewStyle = tree.apply([['s', 2, 'opacity:0.5;']])
  assert.deepEqual(viewStyle, { 'root.c[0].s': 'opacity:0.5;' })
  const imgOps = tree.apply([
    ['im', 3, 'https://cdn.example.com/icon.svg', 'aspectFit'],
    ['s', 3, 'border-radius:4px;'],
  ])
  assert.deepEqual(imgOps, {
    'root.c[1].im': { src: 'https://cdn.example.com/icon.svg', mode: 'aspectFit' },
    'root.c[1].s': 'border-radius:4px;',
  })
  assert.equal(tree.nodes.get(2).tm, undefined)
  assert.equal(tree.nodes.get(2).tc, undefined)
  assert.equal(tree.nodes.get(3).tm, undefined)
  assert.equal(tree.nodes.get(3).tc, undefined)
  assert.equal(tree.tints.size, 0)

  // Non-image views ignore tint without polluting `tree.tints` or adding `tc`/`tm`.
  const nonImgTint = tree.apply([['s', 2, 'opacity:1;', 'rgb(9,9,9)']])
  assert.deepEqual(nonImgTint, { 'root.c[0].s': 'opacity:1;' })
  assert.equal(tree.tints.size, 0)
  assert.equal(tree.nodes.get(2).tm, undefined)
  assert.equal(tree.nodes.get(2).tc, undefined)
})
