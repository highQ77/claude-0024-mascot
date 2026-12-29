// JSON、XML、CSS 與 JavaScript 的語法高亮。只改變顯示的顏色，不影響內容。
const HIGHLIGHT = (() => {
    const LIMIT = 50_000 // 超過這個字數就不上色，避免打字變慢

    const JSON_TOKENS = /(?<key>"(?:\\.|[^"\\\n])*"(?=\s*:))|(?<string>"(?:\\.|[^"\\\n])*"?)|(?<number>-?\b\d+(?:\.\d+)?(?:[eE][+-]?\d+)?\b)|(?<atom>\b(?:true|false|null)\b)/g
    const JS_TOKENS = new RegExp([
        String.raw`(?<comment>\/\/[^\n]*|\/\*[\s\S]*?(?:\*\/|$))`,
        String.raw`(?<tag><\/?script\b[^>\n]*>)`,
        String.raw`(?<string>"(?:\\[\s\S]|[^"\\\n])*"?|'(?:\\[\s\S]|[^'\\\n])*'?|` + '`(?:\\\\[\\s\\S]|[^`\\\\])*`?)',
        String.raw`(?<regex>(?=\/)(?<=(?:^|[=(,:;!&|?{}\[+\n]|\breturn)[ \t]*)\/(?![*\/])(?:\\.|\[(?:\\.|[^\]\\\n])*\]|[^\/\\\n\[])+\/[a-z]*)`,
        String.raw`(?<number>(?<![\w$])(?:0[xXbBoO][\da-fA-F_]+|\d[\d_]*(?:\.\d+)?(?:[eE][+-]?\d+)?)n?)`,
        String.raw`(?<atom>(?<![\w$.])(?:true|false|null|undefined|NaN|Infinity|this|super)(?![\w$]))`,
        String.raw`(?<keyword>(?<![\w$.])(?:async|await|break|case|catch|class|const|continue|debugger|default|delete|do|else|export|extends|finally|for|from|function|get|if|import|in|instanceof|let|new|of|return|set|static|switch|throw|try|typeof|var|void|while|with|yield)(?![\w$]))`,
        String.raw`(?<key>(?=[\p{L}_$])(?<=[{,\n]\s*)[\p{L}_$][\p{L}\w$]*(?=\s*:))`,
        String.raw`(?<call>[\p{L}_$][\p{L}\w$]*(?=\s*\())`,
        String.raw`[\p{L}_$][\p{L}\w$]*`, // 一般名稱，不上色
    ].join('|'), 'gu')

    const XML_TOKENS = /(?<comment><!--[\s\S]*?(?:-->|$))|(?<string><!\[CDATA\[[\s\S]*?(?:\]\]>|$))|(?<keyword><\?[\s\S]*?(?:\?>|$)|<![^>]*>?)|(?<element><\/?[\p{L}_:](?:"[^"]*"|'[^']*'|[^"'<>])*>?)|(?<atom>&(?:#\d+|#x[\da-fA-F]+|[\w.-]+);)/gu
    const ELEMENT_TOKENS = /(?<tag>^<\/?[^\s/>"'=]+|\/?>$)|(?<string>"[^"]*"|'[^']*')|(?<key>[^\s"'=<>/]+(?=\s*=))|[^\s"'=<>/]+/g

    const CSS_TOKENS = new RegExp([
        String.raw`(?<comment>\/\*[\s\S]*?(?:\*\/|$))`,
        String.raw`(?<keyword>@[\w-]+|!important\b)`,
        String.raw`(?<tag>(?=[^\s{};@\/])(?<=(?:^|[{};]|\*\/)\s*)[^{};@\/]+(?=\{))`, // 選擇器
        String.raw`(?<key>(?=[\w-])(?<=(?:^|[{};]|\*\/)\s*)[\w-]+(?=\s*:))`,
        String.raw`(?<string>"(?:\\[\s\S]|[^"\\\n])*"?|'(?:\\[\s\S]|[^'\\\n])*'?)`,
        String.raw`(?<atom>#[\da-fA-F]{3,8}\b)`,
        String.raw`(?<number>(?<![\w-])[+-]?(?:\d+(?:\.\d+)?|\.\d+)(?:%|[a-zA-Z]+)?)`,
        String.raw`(?<call>[\w-]+(?=\())`,
        String.raw`[\w-]+`, // 一般名稱，不上色
    ].join('|'), 'g')

    /** 把文字上色後放進 element。只建立文字節點，內容不會被當成 HTML。 */
    function render(element, text, type) {
        const tokens = { json: JSON_TOKENS, xml: XML_TOKENS, css: CSS_TOKENS, javascript: JS_TOKENS, element: ELEMENT_TOKENS }[type]
        if (!tokens || text.length > LIMIT) return element.replaceChildren(text)
        const parts = []
        let end = 0
        for (const match of text.matchAll(tokens)) {
            const kind = Object.keys(match.groups).find(name => match.groups[name] !== undefined)
            if (!kind) continue
            parts.push(text.slice(end, match.index))
            const span = document.createElement('span')
            span.className = `t-${kind}`
            if (kind === 'element') render(span, match[0], 'element') // 標籤裡再分名稱與屬性
            else span.textContent = match[0]
            parts.push(span)
            end = match.index + match[0].length
        }
        const fragment = document.createDocumentFragment()
        for (const part of [...parts, text.slice(end)]) if (part) fragment.append(part)
        element.replaceChildren(fragment)
    }

    /** 讓輸入框顯示高亮。getType 回傳目前的內容種類；程式修改內容後，要呼叫回傳的函式更新。 */
    function attach(textarea, getType) {
        const box = document.createElement('div')
        const layer = document.createElement('div')
        const paint = document.createElement('div')
        box.className = 'editor'
        layer.className = 'editor-layer'
        layer.ariaHidden = 'true'
        layer.append(paint)
        textarea.replaceWith(box)
        box.append(layer, textarea)

        const align = () => {
            paint.style.width = `${textarea.clientWidth}px` // 扣掉捲軸，換行位置才會一致
            paint.style.transform = `translate(${-textarea.scrollLeft}px, ${-textarea.scrollTop}px)`
        }
        const refresh = () => {
            const type = getType()
            const isCode = type !== 'text'
            const isColored = isCode && textarea.value.length <= LIMIT
            box.classList.toggle('code-mode', isCode)
            box.classList.toggle('colored', isColored)
            render(paint, isColored ? textarea.value : '', type)
            align()
        }
        textarea.addEventListener('input', refresh)
        textarea.addEventListener('scroll', align, { passive: true })
        new ResizeObserver(align).observe(textarea)
        refresh()
        return refresh
    }

    return { render, attach }
})()
