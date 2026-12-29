// MASCOT：把純文字、JSON、XML、CSS、Base64 或 JavaScript 存進 PNG，做成唯讀的資料。任何人都能讀取，沒有加密。
//
//   const blobs = await MASCOT.encode('alert(1)', { author: 'William77', projurl: 'https://example.com', logo: 'logo.png' })
//   const { author, projurl, domain, created, timezone } = await MASCOT.info(blobs[0])
//   const url = await MASCOT.elsewhere(blobs) // 圖片屬於別的網域時，回傳該網域的網址
//   const blobs = await MASCOT.load('mascot-1a2b3c4d-1.png') // 從自己的網站讀取，只要第一張，其他張會自動找齊
//   const { type, text } = await MASCOT.decode(blobs) // type：text、json、xml、css、base64 或 javascript
//
// 每個顏色數值 (0-255) 的最後 2 個位元存資料，顏色最多差 3，肉眼看不出來。
// 4 個顏色數值組成 1 byte，依序為 "MSL"、種類、第幾張、共幾張、4 bytes 代號
// （同一組圖片相同）、4 bytes 長度、gzip 內容。
const MASCOT = (() => {
    const PNG = [137, 80, 78, 71, 13, 10, 26, 10]
    const MAGIC = [77, 83, 76]
    const TYPES = { T: 'text', J: 'json', S: 'javascript', C: 'css', X: 'xml', B: 'base64', 3: 'text' } // 3 是加入種類之前的圖片
    const MAX_SIDE = 1024, MAX_PARTS = 99, HEADER = 14

    const MAX_TEXT = 20 * 1024 * 1024  // 內容解壓縮後的上限
    const MAX_FILE = 8 * 1024 * 1024   // 單張圖片檔的上限，最大尺寸的圖片約 4 MB

    /** 壓縮或解壓縮。結果超過 limit 就立刻停止，避免很小的惡意圖片展開後佔滿記憶體。 */
    async function pipe(bytes, transform, limit = Infinity) {
        const reader = new Blob([bytes]).stream().pipeThrough(transform).getReader()
        const chunks = []
        let size = 0
        for (let next = await reader.read(); !next.done; next = await reader.read()) {
            size += next.value.length
            if (size > limit) {
                reader.cancel().catch(() => {})
                throw tooBig()
            }
            chunks.push(next.value)
        }
        return join(...chunks)
    }
    const tooBig = () => Object.assign(new Error(`內容太大，上限是 ${MAX_TEXT / 1024 / 1024} MB`), { tooBig: true })
    const join = async (...parts) => new Uint8Array(await new Blob(parts).arrayBuffer())
    const uint32 = n => new Uint8Array([n >>> 24, n >>> 16, n >>> 8, n])
    const readUint32 = (bytes, at) => new DataView(bytes.buffer, bytes.byteOffset).getUint32(at)

    /** author 與 projurl（專案網址）必填。回傳 PNG 檔案（File）的陣列。projurl 的網域會畫在圖片最上方。一張放不下就拆成多張，並在右下角標上編號，
     * 並在第一張記錄其他張的檔名。檔名以 name 開頭，多張時加上這組圖片的代號。
     * type 不用寫，會自動判斷，格式有誤時存成純文字。有寫時一定照指定的種類，不符就丟出錯誤。 */
    async function encode(text, {
        name = 'mascot', type, author, projurl, logo, size = 512, logoSize = Math.round(size * .78), background = '#2f5bff', gradient = true,
    } = {}) {
        const labels = checkInfo(author, projurl)
        if (type === undefined) {
            type = typeof text === 'string' ? detect(text) : 'text'
            try { checkContent(type, text) } catch { type = 'text' }
        }
        checkContent(type, text)
        const mark = Object.keys(TYPES).findLast(key => TYPES[key] === type).charCodeAt(0)
        const bytes = new TextEncoder().encode(text)
        if (bytes.length > MAX_TEXT) throw tooBig()
        const packed = await pipe(bytes, new CompressionStream('gzip'))
        const image = logo && await loadImage(logo)
        const id = crypto.getRandomValues(new Uint8Array(4))

        if (!CSS.supports('color', background)) throw new Error('背景顏色格式錯誤')

        const side = Math.max(size, logoSize)
        const room = Math.floor(side * side * 3 / 4) - HEADER
        if (!Number.isInteger(side) || side > MAX_SIDE || room <= 0) throw new Error(`圖片與 logo 的邊長必須是不超過 ${MAX_SIDE} 的整數`)
        const parts = Math.ceil(packed.length / room)
        if (parts > MAX_PARTS) throw new Error(`內容太大，超過 ${MAX_PARTS} 張圖片的上限`)

        if (!/^[\w-]{1,40}$/.test(name)) throw new Error('檔名只能使用英文、數字、底線與連字號，最多 40 個字')
        const code = Array.from(id, byte => byte.toString(16).padStart(2, '0')).join('')
        const names = Array.from({ length: parts }, (_, i) => parts > 1 ? `${name}-${code}-${i + 1}.png` : `${name}.png`)
        const blobs = []
        for (let part = 1; part <= parts; part++) {
            const piece = packed.subarray((part - 1) * room, part * room)
            const content = await join(new Uint8Array([...MAGIC, mark, part, parts]), id, uint32(piece.length), piece)
            const pixels = draw({ image, host: labels.Domain, logoSize, side, background, gradient, label: parts > 1 ? `${part}/${parts}` : '' })
            content.forEach((byte, i) => {
                for (let k = 0; k < 4; k++) {
                    const at = channel(i * 4 + k)
                    pixels[at] = pixels[at] & ~3 | byte >> (6 - k * 2) & 3
                }
            })
            const others = part === 1 && parts > 1 ? { Parts: JSON.stringify(names.slice(1)) } : {}
            blobs.push(new File([await writePng(pixels, side, { ...labels, ...others })], names[part - 1], { type: 'image/png' }))
        }
        return blobs
    }

    /** blobs 是一張圖片或圖片陣列，順序不拘。回傳 { type, text }。 */
    async function decode(blobs) {
        const slots = []
        let set, parts, type, others = []
        for (const blob of [blobs].flat()) {
            const pixels = await readPng(await readFile(blob))
            const data = unpack(pixels, Math.floor(pixels.length * 3 / 16))
            const kind = kindOf(data)
            const part = data[4], key = [kind, ...data.slice(5, 10)].join() // 種類、總張數與這組圖片的代號
            set ??= key
            parts ??= data[5]
            type ??= kind
            if (key !== set) throw new Error('這些圖片不是同一組，不能混用')
            if (part === 1) others = (await info(blob)).others
            slots[part - 1] = data.subarray(HEADER, HEADER + readUint32(data, 10))
        }
        const missing = Array.from({ length: parts }, (_, i) => i).filter(i => !slots[i]).map(i => `${i + 1}/${parts}${others[i - 1] ? `（${others[i - 1]}）` : ''}`)
        if (missing.length) throw new Error(`缺少圖片：${missing.join('、')}`)
        let text
        try {
            // gzip 內含檢查碼，內容損壞時會失敗
            const bytes = await pipe(await join(...slots), new DecompressionStream('gzip'), MAX_TEXT)
            text = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes)
        } catch (error) {
            throw error.tooBig ? error : new Error('圖片內容已損壞')
        }
        checkContent(type, text) // 種類由圖片自行標示，所以讀取時也要檢查
        return { type, text }
    }

    /** 從像素取出前 length 個 byte 的資料。 */
    const unpack = (pixels, length) => Uint8Array.from({ length }, (_, i) =>
        [0, 1, 2, 3].reduce((byte, k) => byte << 2 | pixels[channel(i * 4 + k)] & 3, 0))

    /** 資料開頭標示的內容種類，不是 MASCOT 圖片就丟出錯誤。 */
    function kindOf(data) {
        const kind = TYPES[String.fromCharCode(data[3])]
        if (!kind || MAGIC.some((byte, i) => data[i] !== byte)) throw new Error('這不是 MASCOT 圖片，或是舊版產生的圖片')
        return kind
    }

    /** 計算容量 { used, total }，單位是 byte。used 是壓縮後的內容大小，total 是最多可放的大小。傳入多張時是合計。 */
    async function usage(blobs) {
        let used = 0, total = 0
        for (const blob of [blobs].flat()) {
            const pixels = await readPng(await readFile(blob))
            const room = Math.max(0, Math.floor(pixels.length * 3 / 16) - HEADER)
            const data = unpack(pixels, HEADER)
            kindOf(data)
            used += Math.min(readUint32(data, 10), room)
            total += room
        }
        return { used, total }
    }

    /** 讀取出處 { author, projurl, domain, created, timezone, others }，timezone 是產生圖片的電腦所設定的時區，others 是第一張記錄的其他張檔名，沒有標示的為空字串。任何人都能修改，不能當成證明；顯示時請用 textContent。 */
    async function info(blob) {
        let file = await readFile(blob)
        if (String.fromCharCode(...file.subarray(1, 4)) !== 'PNG') file = new Uint8Array() // 不是 PNG，不用逐段尋找
        const read = (name, limit = 4096) => {
            const prefix = textPrefix(name), body = findChunk(file, 'iTXt', prefix)
            return body ? new TextDecoder().decode(body.subarray(prefix.length).subarray(0, limit)) : ''
        }
        const author = [...plain(read('Author'))]
        return {
            author: author.slice(0, MAX_AUTHOR).join('') + (author.length > MAX_AUTHOR ? '…' : ''),
            projurl: plain(read('Source')), domain: plain(read('Domain')), created: plain(read('Creation Time')),
            timezone: plain(read('Time Zone')), others: checkNames(read('Parts', 16384)),
        }
    }

    /** 檔名來自圖片，任何人都能修改。只接受單純的 PNG 檔名，不接受網址或其他資料夾，不符就全部忽略。 */
    function checkNames(json) {
        try {
            const names = JSON.parse(json)
            const isValid = name => typeof name === 'string' && /^[\w-]{1,60}\.png$/.test(name)
            return Array.isArray(names) && names.length < MAX_PARTS && names.every(isValid) ? names : []
        } catch {
            return []
        }
    }

    /**
     * 圖片載入器：給第一張，依照它記錄的檔名，用 Promise.all 同時下載其他張。回傳整組圖片，可直接交給 decode()。
     * first 是第一張的網址，其他張從同一個資料夾找；也可以是圖片檔（Blob），其他張從 folder 找，預設是網頁所在的資料夾。
     * onProgress(已完成, 總數) 在每張完成時呼叫。只能讀取自己網站上的圖片，任何一張失敗就會取消其餘下載並丟出錯誤。
     */
    async function load(first, { folder = document.baseURI, onProgress = () => {} } = {}) {
        const isFile = first instanceof Blob
        const base = isFile ? new URL(folder, document.baseURI) : new URL(first, document.baseURI)
        const stop = new AbortController()
        const get = async address => {
            const name = decodeURIComponent(address.pathname.split('/').pop())
            const response = await fetch(address, { mode: 'same-origin', signal: stop.signal }) // 只允許自己的網站
            if (!response.ok) throw new Error(`找不到 ${name}`)
            return new File([await response.blob()], name, { type: 'image/png' })
        }
        const head = isFile ? first : await get(base)
        const { others } = await info(head)
        let done = 1
        onProgress(done, others.length + 1)
        const rest = await Promise.all(others.map(async name => {
            const file = await get(new URL(name, base))
            if (!stop.signal.aborted) onProgress(++done, others.length + 1)
            return file
        })).catch(error => {
            stop.abort() // Promise.all 失敗時，其他下載不會自己停止
            throw error
        })
        return [head, ...rest]
    }

    /**
     * 比對圖片標示的網域與目前網頁的網域。相同時回傳 null，不同時回傳該網域的網址（URL）。
     * 直接點兩下開啟的網頁（file://）與 localhost 是自己的電腦，不比對。這只是使用上的提醒，標示可以被修改，不能當成保護。
     */
    async function elsewhere(blobs) {
        if (location.protocol === 'file:' || isLocal(location.hostname)) return null
        for (const { projurl, domain } of await Promise.all([blobs].flat().map(info))) {
            const page = /^https?:$/.test(protocolOf(projurl)) ? new URL(projurl) : null
            const host = domain || page?.host // 較早的圖片只有專案網址
            if (!host || host === location.host) continue
            if (page?.host === host) {
                page.username = page.password = ''
                if (!isLocal(page.hostname)) page.protocol = 'https:'
                return page
            }
            const home = URL.canParse(`https://${host}/`) && new URL(`https://${host}/`)
            if (!home || home.host !== host) throw new Error('圖片標示的網域格式錯誤')
            return home
        }
        return null
    }

    // PNG 標準的文字欄位 iTXt：名稱、未壓縮、不指定語言，後面接 UTF-8 文字
    const textPrefix = name => new TextEncoder().encode(`${name}\0\0\0\0\0`)

    const protocolOf = url => {
        try { return new URL(url).protocol } catch { return '' }
    }

    /** 自己的電腦，可以使用沒有加密的 http://。 */
    const isLocal = hostname => /^(?:(?:.+\.)?localhost|127\.0\.0\.1|\[::1\])$/.test(hostname)

    /** 換行、控制字元與改變文字方向的字元換成空格，避免標示的文字偽裝成其他訊息。 */
    const plain = text => text.replace(/[\p{Cc}\u2028\u2029\u061c\u200e\u200f\u202a-\u202e\u2066-\u2069]+/gu, ' ').trim()
    const MAX_AUTHOR = 60

    function checkInfo(author, projurl) {
        author = plain(String(author ?? ''))
        if (!author) throw new Error('請填寫作者')
        if (!/^https?:$/.test(protocolOf(projurl))) throw new Error('請填寫專案網址（projurl），以 https:// 開頭')
        if ([...author].length > MAX_AUTHOR) throw new Error(`作者最多 ${MAX_AUTHOR} 個字`)
        const { username, password, protocol, hostname, host, href } = new URL(projurl)
        if (protocol === 'http:' && !isLocal(hostname)) throw new Error('專案網址要以 https:// 開頭，只有 localhost 可以使用 http://')
        if (username || password) throw new Error('專案網址不能包含帳號或密碼，因為它會公開在圖片裡')
        const zone = Intl.DateTimeFormat().resolvedOptions().timeZone // 例如 Asia/Taipei
        return { Author: author, Source: href, Domain: host, 'Creation Time': new Date().toISOString(), ...zone && { 'Time Zone': zone } }
    }

    async function readFile(blob) {
        if (blob.size > MAX_FILE) throw new Error(`圖片檔太大，單張上限是 ${MAX_FILE / 1024 / 1024} MB`)
        return new Uint8Array(await blob.arrayBuffer())
    }

    /** 找出第一個指定類型、且以 prefix 開頭的 PNG 區塊內容。 */
    function findChunk(file, type, prefix = []) {
        // MASCOT 圖片只有幾個區塊。限制次數，避免特製的檔案花太多時間
        for (let at = 8, n = 0; at + 12 <= file.length && n < 100; at += 12 + readUint32(file, at), n++) {
            const body = file.subarray(at + 8, at + 8 + readUint32(file, at))
            const matches = String.fromCharCode(...file.subarray(at + 4, at + 8)) === type
            if (matches && prefix.every((byte, i) => body[i] === byte)) return body
        }
    }

    /** 自動判斷內容種類：json、xml、css、base64、javascript 或 text。只看寫法，不會執行內容。
     * 結果可能語法有誤（例如還沒打完），由 checkContent() 做最後檢查。 */
    const detect = (() => {
        // 一行的開頭就是明顯的程式語法
        const SURE = [
            /^[ \t]*(?:const|let|var)[ \t]+(?:[\w$]+[ \t]*(?:[=;,]|$)|[[{][^\n]*=)/m,
            /^[ \t]*(?:async\s+)?function\b\s*\*?\s*[\w$]*\s*\(/m,
            /^[ \t]*class\s+[\w$]+[^\n]*\{/m,
            /^[ \t]*(?:if|for|while|switch)\s*\([^\n]*\)\s*\{/m,
            /^[ \t]*(?:document|window|console|localStorage)\.\w+/m,
            /^[ \t]*\(\s*(?:async\s*)?(?:function\b|\([^\n]*\)\s*=>)/m,
            /^[ \t]*throw\s+new\s/m,
        ]
        // 一般文字也可能出現，所以整份內容都要像程式才算
        const MAYBE = [
            /^[ \t]*[\w$.]+\([^\n]*\)\s*;?\s*(?:\/\/[^\n]*)?$/m, // alert('哈囉')
            /^[ \t]*[\w$.[\]]+\s*[-+*/]?=[^=>]/m,                 // total = 1
            /\)\s*=>|=>\s*\{/,
            /^[ \t]*(?:if|for|while|try|do)\b[^\n]*[({]/m,
        ]
        // 去掉字串與註解後，沒有中文，而且每一行都像程式
        const CODE_LINE = /^\s*(?:return|await|throw|break|continue|else|import|export)\b|[;{}()[\],:`]\s*$|^\s*[.?:&|+)}\]]|^\s*[\w$.[\]]+\s*[-+*/]?=[^=>]/
        const isCode = text => {
            const code = text.replace(/\/\*[\s\S]*?(?:\*\/|$)|\/\/[^\n]*|"(?:\\.|[^"\\\n])*"|'(?:\\.|[^'\\\n])*'|`(?:\\[\s\S]|[^`\\])*`/g, '``')
            return !/\p{Script=Han}/u.test(code) && code.split('\n').every(line => !line.trim() || CODE_LINE.test(line))
        }

        // 開頭是 @media 之類的規則，或「選擇器 { 屬性:」
        const CSS_START = /^\s*(?:@[a-z-]+\b|[\w.#:*[][^{};]*\{\s*(?:[\w-]+\s*:|[&>.#:*[@]))/
        const isUsed = rule => rule.style?.length > 0 || (rule.cssRules ? [...rule.cssRules].some(isUsed) : !rule.style)
        const isCSS = text => {
            const sheet = new CSSStyleSheet() // 沒有套用到網頁，不會改變外觀，也不會下載檔案
            sheet.replaceSync(text.replace(/@import[^;]*(?:;|$)/g, '')) // 這裡不支援 @import
            return [...sheet.cssRules].some(isUsed) // 至少有一個瀏覽器認得的樣式
        }

        return text => {
            // 裡面可能夾帶程式碼，所以不再往下判斷。HTML 與格式有誤的 XML 都當成純文字
            if (/^\s*</.test(text)) return !/^\s*<(?:!doctype\s+)?html\b/i.test(text) && isXML(text) ? 'xml' : 'text'
            if (/^\s*[[{]/.test(text)) {
                try { JSON.parse(text); return 'json' } catch {}
            }
            const head = text.slice(0, 20_000)
            // 一般單字也符合 Base64 的格式，所以要夠長，而且同時有大小寫與數字
            const looksEncoded = /^\s*data:[^,\s]*;base64,/i.test(head) || /^[A-Za-z\d+/=]{64}/.test(head.replace(/\s+/g, '')) && /[a-z]/.test(head) && /[A-Z]/.test(head) && /\d/.test(head)
            if (looksEncoded && isBase64(text)) return 'base64'
            if (CSS_START.test(head.replace(/\/\*[\s\S]*?(?:\*\/|$)/g, '')) && isCSS(text)) return 'css'
            if (SURE.some(rule => rule.test(head))) return 'javascript'
            if (MAYBE.some(rule => rule.test(head)) && isCode(head)) return 'javascript'
            return /^\s*(?:\{\s*"|\[\s*[{["])/.test(head) ? 'json' : 'text'
        }
    })()

    /** 只解析，不會執行內容，也不會下載檔案。 */
    function isXML(text) {
        return !new DOMParser().parseFromString(text, 'application/xml').querySelector('parsererror')
    }

    /** 標準的 Base64，可以換行，也可以是 data:image/png;base64,… 這種網址。 */
    function isBase64(text) {
        const code = text.replace(/^\s*data:[^,\s]*;base64,/i, '').replace(/\s+/g, '')
        return code.length % 4 === 0 && /^[A-Za-z\d+/]*={0,2}$/.test(code)
    }

    /** 大括號是否成對。只做簡單檢查，因為每個瀏覽器支援的 CSS 不同，嚴格檢查會讓圖片換個瀏覽器就打不開。 */
    function isBalanced(css) {
        let depth = 0, hasRule = false, isEmpty = true
        for (let i = 0; i < css.length; i++) { // 只從頭到尾掃一次，避免特製的內容讓網頁卡住
            const char = css[i]
            if (char === '/' && css[i + 1] === '*') {
                const end = css.indexOf('*/', i + 2)
                if (end < 0) break
                i = end + 1
                continue
            }
            if (/\s/.test(char)) continue
            isEmpty = false
            if (char === '\\') i++
            else if (char === '"' || char === "'") {
                for (i++; i < css.length && css[i] !== char && css[i] !== '\n'; i++) if (css[i] === '\\') i++
            } else if (char === '{') {
                depth++
                hasRule = true
            } else if (char === '}' && --depth < 0) return false
            else if (char === '@') hasRule = true
        }
        return depth === 0 && (hasRule || isEmpty)
    }

    /** 只接受 TYPES 列出的種類，內容不符時丟出錯誤。不會執行內容。 */
    function checkContent(type, text) {
        if (!Object.values(TYPES).includes(type)) throw new Error('只支援 text、json、xml、css、base64、javascript')
        // 換行與 tab 以外的控制字元、不完整的 Unicode，代表內容不是文字
        if (typeof text !== 'string' || /[\0-\x08\x0e-\x1f\x7f]/.test(text) || !text.isWellFormed()) {
            throw new Error('內容含有非文字資料')
        }
        if (type === 'xml' && !isXML(text)) throw new Error('不是有效的 XML，請檢查標籤是否成對')
        if (type === 'base64' && !isBase64(text)) throw new Error('不是有效的 Base64')
        if (type === 'css' && !isBalanced(text)) throw new Error('不是有效的 CSS，請檢查大括號是否成對')
        try {
            if (type === 'json') JSON.parse(text)
        } catch (error) {
            if (!(error instanceof SyntaxError)) throw error
            throw new Error(`不是有效的 JSON：${error.message}`)
        }
    }

    /** 第 n 個顏色數值在 pixels 裡的位置（跳過每個像素的 alpha）。 */
    const channel = n => n + Math.floor(n / 3)

    async function loadImage(url) {
        const image = new Image()
        image.src = url
        await image.decode().catch(() => { throw new Error('無法讀取 logo') })
        return image
    }

    /** 畫出背景、logo、最上方的網域與右下角的編號，回傳不透明的 RGBA 像素。 */
    function draw({ image, host, logoSize, side, background, gradient, label }) {
        const ctx = Object.assign(document.createElement('canvas'), { width: side, height: side }).getContext('2d')
        const unit = side / 128, bar = 14 * unit // 網域橫條的高度
        const fill = style => { ctx.fillStyle = style; ctx.fillRect(0, 0, side, side) }
        fill('#fff')
        fill(background)
        if (gradient) {
            const shade = ctx.createLinearGradient(0, 0, side, side) // 左上較亮，中間是原本的顏色，右下較暗
            shade.addColorStop(0, 'rgb(255 255 255 / .34)')
            shade.addColorStop(.5, 'rgb(128 128 128 / 0)')
            shade.addColorStop(1, 'rgb(0 0 20 / .42)')
            fill(shade)
            const glow = ctx.createRadialGradient(side / 2, side * .5, 0, side / 2, side * .5, side * .56) // logo 後方的光
            glow.addColorStop(0, 'rgb(255 255 255 / .42)')
            glow.addColorStop(1, 'rgb(255 255 255 / 0)')
            fill(glow)
        }
        if (image) {
            const scale = logoSize / Math.max(image.width, image.height)
            const w = image.width * scale, h = image.height * scale
            ctx.imageSmoothingQuality = 'high'
            if (gradient) Object.assign(ctx, { shadowColor: 'rgb(0 4 30 / .45)', shadowBlur: 7 * unit, shadowOffsetY: 2.5 * unit })
            ctx.drawImage(image, (side - w) / 2, Math.min(bar + (side - bar - h) / 2, side - h), w, h) // 在橫條下方置中
        }
        ctx.shadowColor = 'transparent'
        ctx.fillStyle = '#000'
        ctx.fillRect(0, 0, side, bar)
        ctx.fillStyle = '#fff'
        ctx.textAlign = 'center'
        ctx.textBaseline = 'middle'
        const room = side - 8 * unit
        const measure = size => { ctx.font = `bold ${size * unit}px system-ui, sans-serif`; return ctx.measureText(host).width }
        measure(Math.max(5.5, Math.min(8.5, 8.5 * room / measure(8.5)))) // 太長時縮小
        while (ctx.measureText(host).width > room) host = `…${host.replace(/^…/, '').slice(1)}` // 還是太長就省略開頭，保留網域的結尾
        ctx.fillText(host, side / 2, bar / 2 + .4 * unit)
        ctx.textBaseline = 'alphabetic'
        if (label) {
            ctx.fillStyle = '#000'
            ctx.beginPath()
            ctx.roundRect(side - 32 * unit, side - 14.5 * unit, 28 * unit, 10.5 * unit, 5.25 * unit)
            ctx.fill()
            ctx.fillStyle = '#fff'
            ctx.font = `bold ${7 * unit}px system-ui, sans-serif`
            ctx.fillText(label, side - 18 * unit, side - 6.8 * unit)
        }
        return new Uint8Array(ctx.getImageData(0, 0, side, side).data)
    }

    // 自行讀寫 PNG：canvas 會更動像素（例如瀏覽器的防追蹤雜訊），資料會因此損壞。
    async function writePng(pixels, side, labels) {
        const rows = new Uint8Array(side * (side * 4 + 1)) // 每列開頭多 1 byte，0 表示沒有 filter
        for (let y = 0; y < side; y++) rows.set(pixels.subarray(y * side * 4, (y + 1) * side * 4), y * (side * 4 + 1) + 1)
        const chunk = async (type, body) => {
            const data = await join(type, body)
            return join(uint32(body.length), data, uint32(crc32(data)))
        }
        return new Blob([
            new Uint8Array(PNG),
            await chunk('IHDR', await join(uint32(side), uint32(side), new Uint8Array([8, 6, 0, 0, 0]))),
            // 要放在 IDAT 之前，macOS 才讀得到
            ...await Promise.all(Object.entries(labels).map(async ([name, value]) => chunk('iTXt', await join(textPrefix(name), value)))),
            await chunk('IDAT', await pipe(rows, new CompressionStream('deflate'))),
            await chunk('IEND', new Uint8Array(0)),
        ], { type: 'image/png' })
    }

    async function readPng(file) {
        const changed = () => new Error('這不是 MASCOT 圖片，或已被壓縮、轉檔')
        if (file.length < 57 || PNG.some((byte, i) => file[i] !== byte)) throw changed()
        const side = readUint32(file, 16), data = findChunk(file, 'IDAT')
        if (!data || file[24] !== 8 || file[25] !== 6 || side > MAX_SIDE || side !== readUint32(file, 20)) throw changed()
        const rows = await pipe(data, new DecompressionStream('deflate'), side * (side * 4 + 1)).catch(() => { throw changed() })
        const stride = side * 4 + 1
        if (rows.length !== side * stride) throw changed()
        for (let at = 0; at < rows.length; at += stride) if (rows[at] !== 0) throw changed()
        return rows.filter((_, i) => i % stride)
    }

    /** 把 encode() 產生的多張圖片打包成一個 ZIP 檔案（File）。PNG 已經壓縮過，所以只打包、不再壓縮。 */
    async function zip(files) {
        const little = (...fields) => new Uint8Array(fields.flatMap(([value, size]) =>
            Array.from({ length: size }, (_, i) => value >>> i * 8 & 255)))
        const now = new Date()
        const time = now.getHours() << 11 | now.getMinutes() << 5 | now.getSeconds() >> 1
        const date = now.getFullYear() - 1980 << 9 | now.getMonth() + 1 << 5 | now.getDate()
        const entries = [], index = []
        let offset = 0
        for (const file of files) {
            const data = new Uint8Array(await file.arrayBuffer()), name = new TextEncoder().encode(file.name)
            // 版本、檔名為 UTF-8、不壓縮、時間、日期、檢查碼、壓縮後與原始大小、檔名長度、額外欄位長度
            const common = little([20, 2], [0x800, 2], [0, 2], [time, 2], [date, 2], [crc32(data), 4],
                [data.length, 4], [data.length, 4], [name.length, 2], [0, 2])
            const entry = await join(little([0x04034b50, 4]), common, name, data)
            entries.push(entry)
            index.push(await join(little([0x02014b50, 4], [20, 2]), common, little([0, 2], [0, 2], [0, 2], [0, 4], [offset, 4]), name))
            offset += entry.length
        }
        const directory = await join(...index)
        const end = little([0x06054b50, 4], [0, 2], [0, 2], [files.length, 2], [files.length, 2], [directory.length, 4], [offset, 4], [0, 2])
        return new File([...entries, directory, end], files[0].name.replace(/(?:-\d+)?\.png$/, '.zip'), { type: 'application/zip' })
    }

    function crc32(bytes) {
        let crc = ~0
        for (const byte of bytes) {
            crc ^= byte
            for (let k = 0; k < 8; k++) crc = crc >>> 1 ^ (crc & 1 ? 0xedb88320 : 0)
        }
        return ~crc >>> 0
    }

    return { encode, decode, info, usage, load, elsewhere, zip, detect }
})()
