// 跟隨滑鼠的特效：柔光、亮起 1 與 0 的像素格、對位框、玻璃邊緣的反光。
// 只在使用滑鼠時啟用；系統設定「減少動態效果」時關閉。滑鼠停下後動畫也會停止。
(() => {
    const CELL = 32      // 與 style.css 的背景格線相同
    const FADE = 900     // 像素格淡出的毫秒數
    const still = matchMedia('(prefers-reduced-motion: reduce)')
    const canvas = document.createElement('canvas')
    const reticle = document.createElement('div')
    canvas.className = 'trail'
    reticle.className = 'reticle'
    canvas.ariaHidden = reticle.ariaHidden = 'true'
    document.body.append(canvas, reticle)
    const ctx = canvas.getContext('2d')
    const glasses = document.querySelectorAll('.glass')

    const cells = new Map()              // '欄,列' => 亮起的時間
    const mouse = { x: 0, y: 0 }         // 滑鼠的實際位置
    const light = { x: 0, y: 0, on: 0 }  // 柔光，慢慢追上滑鼠
    const frame = { x: 0, y: 0 }         // 對位框，追得比較快
    let inside = false, running = false, last = 0

    function resize() {
        const ratio = Math.min(devicePixelRatio, 2)
        canvas.width = innerWidth * ratio
        canvas.height = innerHeight * ratio
        ctx.setTransform(ratio, 0, 0, ratio, 0, 0)
        ctx.font = '600 13px ui-monospace, Menlo, Consolas, monospace'
        ctx.textAlign = 'center'
        ctx.textBaseline = 'middle'
        start()
    }

    function start() {
        if (running) return
        running = true
        last = performance.now()
        requestAnimationFrame(draw)
    }

    function draw(now) {
        const step = Math.min(50, Math.max(0, now - last))
        last = now
        const follow = (item, speed) => {
            const k = 1 - Math.exp(-step / speed)
            item.x += (mouse.x - item.x) * k
            item.y += (mouse.y - item.y) * k
        }
        follow(light, 130)
        follow(frame, 45)
        light.on += ((inside ? 1 : 0) - light.on) * (1 - Math.exp(-step / 160))

        ctx.clearRect(0, 0, innerWidth, innerHeight)
        if (light.on > .01) {
            const glow = ctx.createRadialGradient(light.x, light.y, 0, light.x, light.y, 300)
            glow.addColorStop(0, `rgb(111 233 255 / ${.24 * light.on})`)
            glow.addColorStop(1, 'rgb(111 233 255 / 0)')
            ctx.fillStyle = glow
            ctx.fillRect(light.x - 300, light.y - 300, 600, 600)
        }
        for (const [key, born] of cells) {
            const life = 1 - (now - born) / FADE
            if (life <= 0) { cells.delete(key); continue }
            const [column, row] = key.split(',').map(Number)
            const alpha = Math.min(1, life) ** 1.6
            ctx.fillStyle = `rgb(111 233 255 / ${alpha * .2})`
            ctx.fillRect(column * CELL + 1, row * CELL + 1, CELL - 1, CELL - 1)
            ctx.fillStyle = `rgb(233 250 255 / ${alpha * .9})`
            ctx.fillText((column * 7 + row * 13) % 3 ? '1' : '0', (column + .5) * CELL, (row + .5) * CELL)
        }

        reticle.style.transform = `translate(${frame.x}px, ${frame.y}px)`
        for (const glass of glasses) {
            const box = glass.getBoundingClientRect()
            glass.style.setProperty('--mx', `${light.x - box.left}px`)
            glass.style.setProperty('--my', `${light.y - box.top}px`)
        }

        const moving = Math.hypot(mouse.x - light.x, mouse.y - light.y) > .3 || Math.abs((inside ? 1 : 0) - light.on) > .01
        running = moving || cells.size > 0
        if (running) requestAnimationFrame(draw)
    }

    function leave() {
        inside = false
        document.body.classList.remove('has-mouse')
        start()
    }

    addEventListener('pointermove', event => {
        if (event.pointerType !== 'mouse' || still.matches) { if (inside) leave(); return }
        const { clientX: x, clientY: y } = event
        if (!inside) {
            Object.assign(mouse, { x, y })
            Object.assign(light, { x, y })
            Object.assign(frame, { x, y })
        }
        // 滑很快時，把中間經過的格子也點亮
        const count = Math.ceil(Math.hypot(x - mouse.x, y - mouse.y) / (CELL / 2)) || 1
        for (let i = 1; i <= count; i++) {
            const column = Math.floor((mouse.x + (x - mouse.x) * i / count) / CELL)
            const row = Math.floor((mouse.y + (y - mouse.y) * i / count) / CELL)
            cells.set(`${column},${row}`, performance.now())
        }
        Object.assign(mouse, { x, y })
        inside = true
        document.body.classList.add('has-mouse')
        const target = event.target instanceof Element ? event.target : document.body
        reticle.classList.toggle('typing', target.matches('textarea, input:is([type=text], [type=url], [type=password])'))
        reticle.classList.toggle('aim', !!target.closest('a, button:enabled, label, input'))
        start()
    }, { passive: true })
    addEventListener('pointerdown', () => reticle.classList.add('press'))
    for (const name of ['pointerup', 'pointercancel', 'dragend', 'drop']) addEventListener(name, () => reticle.classList.remove('press'))
    document.documentElement.addEventListener('pointerleave', leave)
    addEventListener('blur', leave)
    addEventListener('resize', resize)
    resize()
})()
