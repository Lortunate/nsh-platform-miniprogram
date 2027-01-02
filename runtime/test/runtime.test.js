'use strict'

const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')

const { safeAreaOf } = require('../nsh/nsh-mp.js')

const NODE_JS = path.join(__dirname, '../components/nsh-node/index.js')
const NODE_WXML = path.join(__dirname, '../components/nsh-node/index.wxml')
const NODE_WXSS = path.join(__dirname, '../components/nsh-node/index.wxss')

test('safeAreaOf converts screen coordinates into page coordinates with a navigation bar', () => {
  // iPhone with native navigation bar (`screenTop` reported by WeChat).
  assert.deepEqual(
    safeAreaOf({
      windowWidth: 390,
      windowHeight: 753,
      screenHeight: 844,
      screenTop: 91,
      safeArea: { top: 47, bottom: 810, left: 0, right: 390 },
    }),
    [0, 0, 34, 0],
  )
  // Same device when `screenTop` is omitted (derived from `screenHeight - windowHeight`).
  assert.deepEqual(
    safeAreaOf({
      windowWidth: 390,
      windowHeight: 753,
      screenHeight: 844,
      safeArea: { top: 47, bottom: 810, left: 0, right: 390 },
    }),
    [0, 0, 34, 0],
  )
})

test('safeAreaOf keeps top and bottom insets without a navigation bar', () => {
  assert.deepEqual(
    safeAreaOf({
      windowWidth: 390,
      windowHeight: 844,
      screenHeight: 844,
      screenTop: 0,
      safeArea: { top: 47, bottom: 810, left: 0, right: 390 },
    }),
    [47, 0, 34, 0],
  )
  // Landscape with horizontal notch insets and no navigation bar.
  assert.deepEqual(
    safeAreaOf({
      windowWidth: 844,
      windowHeight: 390,
      screenHeight: 390,
      screenTop: 0,
      safeArea: { top: 0, bottom: 369, left: 47, right: 797 },
    }),
    [0, 47, 21, 47],
  )
  assert.deepEqual(safeAreaOf(null), [0, 0, 0, 0])
})

test('nsh-node drives video play, pause, and playbackRate via VideoContext', () => {
  let spec = null
  const calls = []
  const prevComponent = global.Component
  const prevWx = global.wx
  try {
    global.Component = (definition) => {
      spec = definition
    }
    global.wx = {
      createVideoContext(id, component) {
        calls.push(['create', id, component])
        return {
          play() {
            calls.push(['play', id])
          },
          pause() {
            calls.push(['pause', id])
          },
          playbackRate(rate) {
            calls.push(['rate', id, rate])
          },
        }
      },
    }
    delete require.cache[require.resolve(NODE_JS)]
    require(NODE_JS)
    assert.ok(spec, 'Component() registered nsh-node')

    const instance = {
      data: {
        node: {
          id: 7,
          k: 'video',
          vd: { src: 'https://example.com/a.mp4', autoplay: true, paused: false, rate: 1.25 },
        },
      },
    }
    for (const [name, fn] of Object.entries(spec.methods)) {
      instance[name] = fn.bind(instance)
    }

    // Observer firing before `ready` is ignored until the element is mounted.
    spec.observers['node.vd'].call(instance, instance.data.node.vd)
    assert.deepEqual(calls, [])

    // Initial mount applies non-default playbackRate while relying on autoplay for playback.
    spec.lifetimes.ready.call(instance)
    assert.equal(calls.length, 2)
    assert.equal(calls[0][0], 'create')
    assert.equal(calls[0][1], 'nsh-v-7')
    assert.equal(calls[0][2], instance)
    assert.deepEqual(calls[1], ['rate', 'nsh-v-7', 1.25])

    // Transition to paused calls pause().
    instance.data.node.vd = { src: 'https://example.com/a.mp4', autoplay: false, paused: true, rate: 1.25 }
    spec.observers['node.vd'].call(instance, instance.data.node.vd)
    assert.deepEqual(calls.slice(2), [['pause', 'nsh-v-7']])

    // Transition back to playing with a new rate calls playbackRate() and play().
    instance.data.node.vd = { src: 'https://example.com/a.mp4', autoplay: true, paused: false, rate: 2 }
    spec.observers['node.vd'].call(instance, instance.data.node.vd)
    assert.deepEqual(calls.slice(3), [
      ['rate', 'nsh-v-7', 2],
      ['play', 'nsh-v-7'],
    ])

    // Unchanged playback state (e.g. toggling muted) emits no extra context calls.
    instance.data.node.vd = { src: 'https://example.com/a.mp4', autoplay: true, paused: false, rate: 2, muted: true }
    spec.observers['node.vd'].call(instance, instance.data.node.vd)
    assert.equal(calls.length, 5)

    // Source switch while playing re-applies non-default rate and calls play().
    instance.data.node.vd = { src: 'https://example.com/b.mp4', autoplay: true, paused: false, rate: 1.5 }
    spec.observers['node.vd'].call(instance, instance.data.node.vd)
    assert.deepEqual(calls.slice(5), [
      ['rate', 'nsh-v-7', 1.5],
      ['play', 'nsh-v-7'],
    ])

    spec.lifetimes.detached.call(instance)
  } finally {
    if (prevComponent === undefined) delete global.Component
    else global.Component = prevComponent
    if (prevWx === undefined) delete global.wx
    else global.wx = prevWx
  }
})

test('nsh-node template sets stable video id and disables adjust-position on inputs', () => {
  const wxml = fs.readFileSync(NODE_WXML, 'utf8')
  assert.match(wxml, /<video[\s\S]*?id="nsh-v-\{\{node\.id\}\}"/)
  const textarea = wxml.match(/<textarea[\s\S]*?\/>/)
  const input = wxml.match(/<input[\s\S]*?\/>/)
  assert.ok(textarea && textarea[0].includes('adjust-position="{{false}}"'))
  assert.ok(input && input[0].includes('adjust-position="{{false}}"'))
})

test('nsh-node draws borders via ::after on containers and .hl on leaf media without extra border views', () => {
  const wxml = fs.readFileSync(NODE_WXML, 'utf8')
  const wxss = fs.readFileSync(NODE_WXSS, 'utf8')

  // No extra <view class="bd"> elements anywhere in the template.
  assert.equal(wxml.includes('class="bd"'), false, 'template must not render extra .bd views')
  assert.equal(wxss.includes('.bd'), false, 'stylesheet must not define obsolete .bd rule')

  // Bordered scroll view wraps <scroll-view class="sv"> inside <view class="n hb">;
  // borderless scroll view renders <scroll-view class="n"> directly with 0 wrapper views.
  const borderedScrollEnd = wxml.indexOf("<scroll-view\n  wx:elif=\"{{node.k === 'scroll'}}\"")
  assert.ok(borderedScrollEnd > 0, 'expected separate borderless <scroll-view> branch')
  const borderedScroll = wxml.slice(0, borderedScrollEnd)
  assert.match(
    borderedScroll,
    /<view[\s\S]*?wx:if="\{\{node\.k === 'scroll' && node\.bd\}\}"[\s\S]*?class="n hb"[\s\S]*?<scroll-view[\s\S]*?class="sv"[\s\S]*?<\/scroll-view>[\s\S]*?<\/view>/,
  )
  const imageStart = wxml.indexOf("<image\n  wx:elif=\"{{node.k === 'image'}}\"")
  const plainScroll = wxml.slice(borderedScrollEnd, imageStart)
  assert.match(
    plainScroll,
    /^<scroll-view\s+wx:elif="\{\{node\.k === 'scroll'\}\}"\s+class="n"[\s\S]*?<\/scroll-view>\s*$/,
  )

  // Leaf media elements toggle `.hl` without injecting node.bd into inline style.
  const imageTag = wxml.match(/<image\s+wx:elif="\{\{node\.k === 'image'\}\}"[\s\S]*?\/>/)
  const videoTag = wxml.match(/<video\s+wx:elif="\{\{node\.k === 'video'\}\}"[\s\S]*?\/>/)
  assert.ok(imageTag && imageTag[0].includes("class=\"n {{node.bd ? 'hl' : ''}}\""))
  assert.ok(videoTag && videoTag[0].includes("class=\"n {{node.bd ? 'hl' : ''}}\""))
  assert.equal(imageTag[0].includes('node.bd ||'), false)
  assert.equal(videoTag[0].includes('node.bd ||'), false)

  // Input and default view branches toggle `.hb` directly with 0 extra wrapper views.
  const inputStart = wxml.indexOf("wx:elif=\"{{node.k === 'input'}}\"")
  const defaultStart = wxml.indexOf('wx:else\n  class="n ')
  assert.ok(inputStart > 0 && defaultStart > inputStart)
  const inputBlock = wxml.slice(inputStart, defaultStart)
  const defaultBlock = wxml.slice(defaultStart)
  assert.ok(inputBlock.includes("class=\"n {{node.bd ? 'hb' : ''}}\""))
  assert.ok(defaultBlock.includes("class=\"n {{node.bd ? 'hb' : ''}}\""))

  // `.hb` and `.hl` both reset `--bw`/`--bs`/`--bc` so parent borders never leak into nested bordered children.
  const hbRule = wxss.match(/\.hb\s*\{[\s\S]*?\}/)
  const hbAfterRule = wxss.match(/\.hb::after\s*\{[\s\S]*?\}/)
  const hlRule = wxss.match(/\.hl\s*\{[\s\S]*?\}/)
  assert.ok(hbRule, 'expected .hb rule in index.wxss')
  assert.ok(hbAfterRule, 'expected .hb::after rule in index.wxss')
  assert.ok(hlRule, 'expected .hl rule in index.wxss')

  for (const [name, rule] of [
    ['.hb', hbRule[0]],
    ['.hl', hlRule[0]],
  ]) {
    for (const reset of ['--bw: 0;', '--bs: solid;', '--bc: transparent;']) {
      assert.ok(rule.includes(reset), `missing ${reset} reset in ${name} rule`)
    }
  }
  for (const prop of [
    'content: "";',
    'position: absolute;',
    'left: 0;',
    'top: 0;',
    'width: 100%;',
    'height: 100%;',
    'box-sizing: border-box;',
    'border-radius: inherit;',
    'pointer-events: none;',
    'border-width: var(--bw);',
    'border-style: var(--bs);',
    'border-color: var(--bc);',
  ]) {
    assert.ok(hbAfterRule[0].includes(prop), `missing ${prop} in .hb::after rule`)
  }
  for (const prop of ['border-width: var(--bw);', 'border-style: var(--bs);', 'border-color: var(--bc);']) {
    assert.ok(hlRule[0].includes(prop), `missing ${prop} in .hl rule`)
  }
  const svRule = wxss.match(/\.sv\s*\{[\s\S]*?\}/)
  assert.ok(svRule && svRule[0].includes('border-radius: inherit;'))
})
