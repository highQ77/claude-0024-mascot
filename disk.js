// 磁片插入與退出的動畫。只影響畫面，不會延後讀取或產生的結果。
const DISK = (() => {
    const still = matchMedia('(prefers-reduced-motion: reduce)')
    const bay = document.querySelector('.bay')
    const print = bay.querySelector('.print')
    const inside = 'translateY(calc(-100% - 24px))' // 完全進入插槽
    let motion

    /** 播放動畫，回傳磁片開始退出前的毫秒數。 */
    function play(frames, duration, wait) {
        if (still.matches) return 0
        motion?.cancel()
        bay.classList.add('busy')
        const current = motion = print.animate(frames, { duration })
        current.onfinish = () => { if (current === motion) { motion = null; bay.classList.remove('busy') } }
        return wait
    }

    return {
        /** 插入、讀寫、退出。 */
        insert: () => play([
            { transform: 'none', easing: 'cubic-bezier(.5, 0, .8, .5)' },
            { transform: inside, offset: .34 },
            { transform: inside, offset: .62, easing: 'cubic-bezier(.15, .8, .3, 1)' },
            { transform: 'none' },
        ], 1500, 930),
        /** 只退出。 */
        eject: () => play([
            { transform: inside, easing: 'cubic-bezier(.15, .8, .3, 1)' },
            { transform: 'none' },
        ], 750, 0),
    }
})()
