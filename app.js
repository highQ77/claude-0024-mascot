const $ = id => document.getElementById(id)

// 第一次開啟時展示的範例，內容真的存在圖片裡
const DEMO = {
    text: '恭喜你讀到這段訊息！🐱\n\n這張圖片就像一張防寫的磁片：誰都可以讀，但不能直接修改。\n接下來換你試試：輸入自己的內容，再按「產生圖片」。',
    author: 'William77',
    projurl: 'https://highq77.github.io/claude-0024-mascot/',
}
const STILL = matchMedia('(prefers-reduced-motion: reduce)')

let logo = DEFAULT_LOGO
let mode = 'demo'     // 畫面上的圖片：demo 範例、made 自己產生、opened 開啟的檔案

const LABELS = { text: '純文字', json: 'JSON', xml: 'XML', css: 'CSS', base64: 'Base64', javascript: 'JavaScript' }
let known = { text: '', type: 'text' } // 上次的判斷結果
function typeOf() {
    const text = $('text').value
    if (text !== known.text) known = { text, type: MASCOT.detect(text) }
    return known.type
}
// HTML 與還沒打完的 XML 會存成純文字，但仍然上色
const looksLikeXML = text => /^\s*<[?!\p{L}_][^>]*>/u.test(text)
const colorOf = (text, type) => type === 'text' && looksLikeXML(text) ? 'xml' : type
const highlight = HIGHLIGHT.attach($('text'), () => colorOf($('text').value, typeOf()))

/** 執行動作並把結果或錯誤顯示在狀態列。 */
const attempt = action => async event => {
    $('leave').close() // 有新的動作時，關閉上一次的確認視窗
    try {
        const result = await action(event)
        if (result instanceof URL) leaveFor(result)
        else say(result ?? '', 'ok')
    } catch (error) {
        say(error.message, 'bad')
    }
}
function say(message, state) {
    $('status').textContent = message
    $('status').dataset.state = state
}

/** 圖片屬於別的網域：跳出視窗確認，按下按鈕才前往。網址來自圖片，任何人都能填寫，所以不自動前往。 */
function leaveFor(url) {
    say('', '')
    $('leaveUrl').textContent = url.href
    $('leaveGo').textContent = `前往 ${url.host}`
    $('leaveGo').onclick = () => location.assign(url)
    $('leave').showModal() // 焦點會先放在「留在這裡」，避免不小心按下前往
}
function stay() {
    $('leave').close()
    say('已留在這個頁面，沒有顯示圖片的內容。', '')
}
$('leaveStay').onclick = stay
$('leave').oncancel = event => { event.preventDefault(); stay() } // 按下 Esc
$('leave').onclick = event => { if (event.target === $('leave')) stay() } // 按下視窗外面

async function copy(button, text) {
    try {
        await navigator.clipboard.writeText(text)
        button.textContent = '已複製'
    } catch {
        button.textContent = '請手動選取'
    }
    setTimeout(() => { button.textContent = '複製' }, 1500)
}

// ---- 預覽 ----

/** 顯示一組圖片。from 與 to 是資料層一開始與最後露出的百分比，move 是磁片的動畫。 */
async function show(blobs, caption, from, to, move) {
    const old = [...$('images').children].map(link => link.href)
    setTimeout(() => old.forEach(url => URL.revokeObjectURL(url)), 60_000) // 上一組可能還在下載
    $('images').replaceChildren(...blobs.map((blob, i) => {
        const link = document.createElement('a')
        link.href = URL.createObjectURL(blob)
        link.download = blob.name
        link.title = '點一下單獨下載'
        const img = new Image()
        img.src = link.href
        img.alt = `下載第 ${i + 1} 張，共 ${blobs.length} 張`
        link.append(img)
        link.onpointerenter = link.onfocus = () => view(blob, link.href)
        return link
    }))
    $('images').hidden = blobs.length < 2
    $('caption').textContent = caption
    showUsage(await MASCOT.usage(blobs), blobs.length)
    await view(blobs[0], $('images').firstChild.href)
    sweep(from, to, move?.())
}

/** 顯示已用容量與總容量，多張時是整組的合計。 */
function showUsage({ used, total }, count) {
    const percent = Math.floor(used / total * 1000) / 10 // 無條件捨去，沒放滿就不會顯示 100%
    $('usageText').textContent = `${count > 1 ? `${count} 張合計` : '容量'}：壓縮後已用 ${sizeOf(used)}，總容量 ${sizeOf(total)}（${percent < .1 ? '不到 0.1' : percent}%）`
    $('usageBar').style.width = `${used / total * 100}%`
    $('usage').hidden = false
}
function sizeOf(bytes) {
    if (bytes < 1024) return `${bytes} B`
    const mega = bytes >= 1024 * 1024
    return `${+(bytes / (mega ? 1024 * 1024 : 1024)).toFixed(mega ? 2 : 1)} ${mega ? 'MB' : 'KB'}`
}

/**
 * 在畫框裡顯示一張圖片，並畫出它的資料層：把圖片分成小格，每格取樣一個像素畫成圓點。
 * 圓點越大，像素最後 2 個位元的數值越大；真正存有資料的位置會發亮。
 */
async function view(blob, url) {
    $('picture').src = url
    const bitmap = await createImageBitmap(blob)
    const side = bitmap.width
    const source = new OffscreenCanvas(side, side).getContext('2d', { willReadFrequently: true })
    source.drawImage(bitmap, 0, 0)
    const pixels = source.getImageData(0, 0, side, side).data
    const end = dataEnd(pixels)

    const layer = $('layer'), dots = Math.min(64, side), step = side / dots, cell = 12
    layer.width = layer.height = dots * cell
    const ctx = layer.getContext('2d')
    ctx.fillStyle = '#080d1e'
    ctx.fillRect(0, 0, layer.width, layer.height)
    for (let y = 0; y < dots; y++) for (let x = 0; x < dots; x++) {
        const first = Math.floor(y * step) * side + Math.floor(x * step)
        const at = (first < end ? first : Math.floor((y + .5) * step) * side + Math.floor((x + .5) * step)) * 4
        const [r, g, b] = pixels.subarray(at, at + 3)
        const amount = ((r & 3) + (g & 3) + (b & 3)) / 9
        const lift = first < end ? .5 : .16 // 混入亮青色的比例
        ctx.fillStyle = `rgb(${r + (111 - r) * lift} ${g + (233 - g) * lift} ${b + (255 - b) * lift})`
        ctx.beginPath()
        ctx.arc((x + .5) * cell, (y + .5) * cell, cell * (.17 + .3 * amount), 0, 7)
        ctx.fill()
    }
}

/** 資料用到第幾個像素。每個像素存 6 個位元，長度寫在第 10 個 byte 開始的 4 bytes。 */
function dataEnd(pixels) {
    const bits = i => pixels[Math.floor(i / 3) * 4 + i % 3] & 3
    let length = 0
    for (let i = 40; i < 56; i++) length = length * 4 + bits(i)
    return Math.ceil((14 + length) * 4 / 3)
}


let frame
function setReveal(percent) {
    $('reveal').value = percent
    $('frame').style.setProperty('--reveal', `${percent}%`)
    $('frame').querySelector('i').hidden = percent <= 0 || percent >= 100
}
function sweep(from, to, wait = 0) {
    cancelAnimationFrame(frame)
    if (STILL.matches || from === to) return setReveal(to)
    const start = performance.now() + wait
    const step = now => {
        const t = Math.min(1, Math.max(0, now - start) / 1100)
        setReveal(from + (to - from) * (1 - (1 - t) ** 3))
        if (t < 1) frame = requestAnimationFrame(step)
    }
    step(performance.now())
}
$('reveal').oninput = () => { cancelAnimationFrame(frame); setReveal($('reveal').valueAsNumber) }
$('frame').onpointerdown = $('frame').onpointermove = event => {
    if (event.type === 'pointerdown') $('frame').setPointerCapture(event.pointerId)
    if (!event.buttons) return
    cancelAnimationFrame(frame)
    const box = $('frame').getBoundingClientRect()
    setReveal(Math.min(100, Math.max(0, 100 - (event.clientX - box.left) / box.width * 100)))
}

// ---- 產生 ----

const style = () => ({ logo, background: $('background').value, gradient: $('gradient').checked })

async function showDemo(from = 38) {
    const blobs = await MASCOT.encode(DEMO.text, { ...DEMO, ...style() })
    await show(blobs, '這張範例圖裡，真的存了一段訊息', from, 38, from === 38 ? undefined : DISK.eject)
}

async function encode() {
    const text = $('text').value
    if (!text) throw new Error('請先輸入內容')
    const save = type => MASCOT.encode(text, { type, author: $('author').value, projurl: $('projurl').value, ...style() })
    let type = typeOf(), problem = ''
    const blobs = await save(type).catch(error => {
        if (!error.message.startsWith('不是有效的')) throw error
        problem = `內容像 ${LABELS[type]}，但${error.message}。已改存成純文字。`
        type = 'text'
        return save(type)
    })
    remember()
    await show(blobs, blobs.length > 1 ? `共 ${blobs.length} 張，讀取時可以用「開啟資料夾」` : '內容已存進這張圖片', mode === 'made' ? 0 : 100, 0, mode === 'made' ? undefined : DISK.insert)
    mode = 'made'
    $('output').hidden = $('folder').hidden = true // 畫面上已經換成新的圖片
    return { blobs, result: `${problem || '完成，'}共 ${blobs.length} 張（${LABELS[type]}）` }
}
$('encode').onclick = attempt(async () => {
    mode = 'demo' // 每次按下按鈕都播放一次資料存進圖片的動畫
    $('encode').disabled = true
    try {
        const { blobs, result } = await encode()
        await download(blobs)
        const { search, hash } = new URL($('projurl').value)
        const warning = search || hash ? '請注意：專案網址中 ? 或 # 後面的內容也會公開在圖片裡，如果有登入代碼等私人資料，請刪除圖片並重新產生。' : ''
        return `${result}，${blobs.length > 1 ? '已打包成 ZIP 並' : '已'}開始下載。${warning}傳送時請用「檔案」方式，圖片被壓縮後無法讀回。`
    } finally {
        $('encode').disabled = false
    }
})

/** 只有一張時直接下載 PNG，多張時打包成一個 ZIP。 */
async function download(files) {
    const file = files.length > 1 ? await MASCOT.zip(files) : files[0]
    const link = document.createElement('a')
    link.href = URL.createObjectURL(file)
    link.download = file.name
    link.click()
    setTimeout(() => URL.revokeObjectURL(link.href), 60_000)
}

// ---- 外觀 ----

/** 讓整個畫面的漸層跟著選的顏色改變。 */
function paint() {
    const color = $('background').value
    document.documentElement.style.setProperty('--field', color)
    for (const swatch of document.querySelectorAll('.swatch')) swatch.setAttribute('aria-pressed', swatch.value === color)
}
/** 外觀改變時立即更新圖片。開啟的檔案維持原樣。 */
async function restyle() {
    paint()
    if (mode === 'made') {
        await encode()
        return '外觀已更新。要下載這個版本，請再按一次「產生圖片」。'
    }
    if (mode === 'demo') await showDemo()
}
$('background').oninput = paint
$('background').onchange = $('gradient').onchange = attempt(restyle)
for (const swatch of document.querySelectorAll('.swatch')) {
    swatch.style.background = swatch.value
    swatch.onclick = () => {
        $('background').value = swatch.value
        $('background').dispatchEvent(new Event('change'))
    }
}

$('pickLogo').onclick = () => $('logoFile').click()
$('logoFile').onchange = attempt(async ({ target }) => {
    const [file] = target.files
    if (!file) return
    const url = URL.createObjectURL(file)
    target.value = ''
    const image = new Image()
    image.src = url
    await image.decode().catch(() => { throw new Error('無法讀取這張 logo') })
    logo = url
    return await restyle() ?? '已更換 logo。'
})

// ---- 讀取 ----

/** 只選了多張中的第一張時，從網站上同一個資料夾載入其他張。圖片屬於別的網域時回傳該網址。 */
async function loadOthers(file) {
    const { others } = await MASCOT.info(file)
    if (!others.length || location.protocol === 'file:') return [file] // 點兩下開啟時，瀏覽器不允許讀取其他檔案
    const url = await MASCOT.elsewhere(file)
    if (url) return url
    return MASCOT.load(file, { onProgress: (done, total) => say(`正在載入 ${done}/${total} 張…`, '') }).catch(error => {
        throw new Error(`${error.message}。請把整組圖片放在這個網頁的資料夾，或一次選取全部圖片。`)
    })
}

/** 圖片記錄的是世界標準時間，換成這台電腦的當地時間，例如 2026-12-29 09:43:07.402。格式不對時回傳空字串。 */
function localTime(created) {
    const time = new Date(created)
    if (isNaN(time)) return ''
    const pad = (number, length = 2) => String(number).padStart(length, '0')
    const date = [time.getFullYear(), pad(time.getMonth() + 1), pad(time.getDate())].join('-')
    const clock = [time.getHours(), time.getMinutes(), time.getSeconds()].map(number => pad(number)).join(':')
    return `${date} ${clock}.${pad(time.getMilliseconds(), 3)}`
}

/** 時區來自圖片，任何人都能修改。不是有效的時區名稱時回傳空字串。 */
function validZone(timezone) {
    try {
        return timezone && Intl.DateTimeFormat('en', { timeZone: timezone }) && timezone
    } catch {
        return ''
    }
}

async function openImages(files) {
    if (!files.length) return
    $('output').hidden = true
    if (files.length === 1) {
        const result = await loadOthers(files[0])
        if (result instanceof URL) return result
        files = result
    }
    const { type, text } = await MASCOT.decode(files)
    const url = await MASCOT.elsewhere(files)
    if (url) return url
    mode = 'opened'
    await show(files, files.length > 1 ? `已開啟 ${files.length} 張圖片` : files[0].name, 0, 100, DISK.insert)
    showOutput(text, type)
    const infos = await Promise.all(files.map(MASCOT.info))
    const list = values => [...new Set(values)].filter(Boolean).join('；')
    const origins = list(infos.map(({ author, projurl }) => `${author || '未標示作者'}，${projurl || '未標示專案網址'}`))
    const times = list(infos.map(({ created }) => localTime(created)))
    const zone = Intl.DateTimeFormat().resolvedOptions().timeZone // 看圖片的人的時區，上面的時間用它換算
    const authorZone = list(infos.map(({ timezone }) => validZone(timezone))) // 較早的圖片沒有標示
    return `已讀取 ${files.length} 張圖片。\n圖片標示的出處：${origins}` + (times && `\n產生時間：${times}（你的時區 ${zone}）`) + (authorZone && `\n作者的時區：${authorZone}`)
}

/** 在按鈕下方顯示讀出的內容。只當成文字顯示，不會執行。 */
const SHOWN = 200_000 // 太長時只顯示前面，避免畫面變慢
let output = ''
function showOutput(text, type) {
    output = text
    const color = colorOf(text, type)
    const more = text.length > SHOWN ? `，只顯示前 ${SHOWN / 10_000} 萬字，複製可取得全部` : ''
    $('outputTitle').textContent = `圖片內容（${LABELS[type]}${more}）`
    $('outputText').classList.toggle('plain', color === 'text')
    HIGHLIGHT.render($('outputText'), text.slice(0, SHOWN), color)
    $('outputText').scrollTop = 0
    $('output').hidden = false
    $('output').scrollIntoView({ block: 'nearest' })
}
$('copyOutput').onclick = () => copy($('copyOutput'), output)

$('open').onclick = () => $('imageFile').click()
$('imageFile').onchange = attempt(({ target }) => {
    const files = [...target.files]
    target.value = ''
    if (files.length) $('folder').hidden = true
    return openImages(files)
})

// ---- 資料夾 ----

const MAX_PNGS = 3000

/** 從資料夾的檔案 [{ file, folder }] 找出 MASCOT 圖片。只有一組就直接開啟，多組則列出來選。 */
async function openFolder(items) {
    if (!items.length) return
    $('output').hidden = $('folder').hidden = true
    const pngs = items.filter(({ file }) => /^[^.].*\.png$/i.test(file.name))
    if (pngs.length > MAX_PNGS) throw new Error(`資料夾裡有超過 ${MAX_PNGS} 張 PNG，請選擇範圍小一點的資料夾`)
    say('正在尋找圖片…', '')
    // 圖片的標示都在檔案開頭，只讀前面一小段就夠了
    const found = (await Promise.all(pngs.map(async item => ({ ...item, info: await MASCOT.info(item.file.slice(0, 65536)) }))))
        .filter(({ info }) => info.author && info.projurl)
    const pathOf = (folder, name) => `${folder}/${name}`
    const byPath = new Map(found.map(item => [pathOf(item.folder, item.file.name), item.file]))
    const followers = new Set(found.flatMap(({ folder, info }) => info.others.map(name => pathOf(folder, name))))
    const sets = found
        .filter(({ folder, file }) => !followers.has(pathOf(folder, file.name)))
        .map(({ folder, file, info }) => ({
            folder, info, total: info.others.length + 1,
            files: [file, ...info.others.map(name => byPath.get(pathOf(folder, name))).filter(Boolean)],
        }))
        .sort((a, b) => b.info.created.localeCompare(a.info.created)) // 新的在前
    if (!sets.length) throw new Error('這個資料夾裡沒有 MASCOT 圖片')
    if (sets.length === 1) return openImages(sets[0].files)

    $('folderTitle').textContent = `資料夾裡有 ${sets.length} 組圖片`
    $('folderSets').replaceChildren(...sets.map(({ folder, files, info, total }) => {
        const button = document.createElement('button')
        const detail = document.createElement('small')
        const count = files.length < total ? `缺 ${total - files.length} 張，共 ${total} 張` : `${total} 張`
        detail.textContent = [count, info.author, localTime(info.created), folder].filter(Boolean).join('，')
        button.append(files[0].name, detail)
        button.onclick = attempt(() => {
            for (const other of $('folderSets').children) other.setAttribute('aria-pressed', other === button)
            return openImages(files)
        })
        return button
    }))
    $('folder').hidden = false
    $('folder').scrollIntoView({ block: 'nearest' })
    return '請選擇要讀取的一組。'
}

/** 列出拖放進來的資料夾與檔案，包含裡面的資料夾。 */
async function listFiles(entries, folder = '') {
    const lists = await Promise.all(entries.map(async entry => {
        if (entry.kind === 'directory' || entry.isDirectory) {
            return listFiles(await childrenOf(entry), folder ? `${folder}/${entry.name}` : entry.name)
        }
        if (!/\.png$/i.test(entry.name)) return []
        const file = entry.getFile ? await entry.getFile() : await new Promise((resolve, reject) => entry.file(resolve, reject))
        return [{ file, folder }]
    }))
    return lists.flat()
}

/** 資料夾的下一層。entry 是 FileSystemHandle，或舊方法的 FileSystemEntry。 */
async function childrenOf(entry) {
    const children = []
    if (entry.values) {
        for await (const child of entry.values()) children.push(child)
        return children
    }
    const reader = entry.createReader()
    for (;;) { // 一次最多給 100 個，要讀到沒有為止
        const batch = await new Promise((resolve, reject) => reader.readEntries(resolve, reject))
        if (!batch.length) return children
        children.push(...batch)
    }
}

$('openFolder').hidden = !('webkitdirectory' in $('folderFiles'))
$('openFolder').onclick = () => $('folderFiles').click()
$('folderFiles').onchange = attempt(({ target }) => {
    const items = [...target.files].map(file => ({ file, folder: file.webkitRelativePath.split('/').slice(0, -1).join('/') }))
    target.value = ''
    return openFolder(items)
})

// 整頁都能拖放圖片與資料夾，避免放錯位置時瀏覽器直接跳去開啟檔案
const hasFiles = event => event.dataTransfer?.types.includes('Files')
addEventListener('dragover', event => {
    if (!hasFiles(event)) return
    event.preventDefault()
    $('stage').classList.add('dropping')
})
addEventListener('dragleave', event => { if (!event.relatedTarget) $('stage').classList.remove('dropping') })
addEventListener('drop', event => {
    if (!hasFiles(event)) return
    event.preventDefault()
    $('stage').classList.remove('dropping')
    // 放開後瀏覽器就會清除資料，所以要先取出
    const files = [...event.dataTransfer.files]
    const items = [...event.dataTransfer.items].filter(item => item.kind === 'file')
    const entries = items.map(item => item.webkitGetAsEntry?.()).filter(Boolean)
    const hasFolder = entries.some(entry => entry.isDirectory)
    // 直接點兩下開啟網頁時，Chrome 不允許用 webkitGetAsEntry 讀取檔案，所以優先用新方法
    const handles = hasFolder && items[0].getAsFileSystemHandle ? Promise.all(items.map(item => item.getAsFileSystemHandle())) : null
    attempt(async () => {
        if (hasFolder) return openFolder(await listFiles(handles ? (await handles).filter(Boolean) : entries))
        $('folder').hidden = true
        return openImages(files)
    })()
})

// ---- 記住設定 ----

// 記住作者、專案網址與背景顏色，下次不用重填。瀏覽器停用儲存功能時略過。
const FIELDS = ['author', 'projurl', 'background']
const keyOf = id => id === 'background' ? 'mascot-color' : `mascot-${id}`
function remember() {
    try { FIELDS.forEach(id => localStorage.setItem(keyOf(id), $(id).value)) } catch {}
}
try { FIELDS.forEach(id => { $(id).value = localStorage.getItem(keyOf(id)) ?? $(id).value }) } catch {}

// ---- 教學 ----

for (const pre of document.querySelectorAll('.guide pre')) {
    HIGHLIGHT.render(pre.querySelector('code') ?? pre, pre.textContent, 'javascript')
    const box = document.createElement('div')
    box.className = 'code'
    pre.replaceWith(box)
    const button = document.createElement('button')
    button.type = 'button'
    button.textContent = '複製'
    button.onclick = () => copy(button, pre.textContent)
    box.append(pre, button)
}

// 在目錄標示目前閱讀的章節
const current = new IntersectionObserver(entries => {
    for (const { isIntersecting, target } of entries) {
        if (!isIntersecting) continue
        document.querySelector('.toc [aria-current]')?.removeAttribute('aria-current')
        document.querySelector(`.toc [href="#${target.id}"]`).setAttribute('aria-current', 'true')
    }
}, { rootMargin: '-20% 0px -70%' })
document.querySelectorAll('.guide section').forEach(section => current.observe(section))

addEventListener('pageshow', highlight) // 瀏覽器可能還原上次輸入的內容
paint()
showDemo(100).catch(error => say(error.message, 'bad'))
