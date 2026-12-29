# MASCOT

唯讀字串載體 - by William77 2025-07-20｜[示範網站](https://highq77.github.io/claude-0024-mascot/)

把純文字、JSON、XML、CSS、Base64 或 JavaScript 做成唯讀的 PNG 圖片，像一張防寫的磁片：任何人都能讀取，但不能直接修改。一張放不下就自動拆成多張。直接點兩下 `index.html` 就能使用，不需要安裝任何東西。逐步教學在同一頁的下方。

```html
<script src="mascot.js"></script>
<script>
    async function demo() {
        const blobs = await MASCOT.encode('你好', {
            author: 'William77', projurl: 'https://highq77.github.io/claude-0024-mascot/', logo: 'logo.png',
        })
        const { type, text } = await MASCOT.decode(blobs)
        document.body.append(text)
    }
    demo()
</script>
```

- 內容種類會自動判斷，不用寫 `type`。格式有誤時，會存成純文字。想固定種類時可以加上 `type`，不符就報錯。讀取時 `decode()` 會回傳 `type`。支援以下六種：

  | `type`       | 檢查方式                                 |
  | ------------ | ---------------------------------------- |
  | `text`       | 必須是文字，不接受二進位資料             |
  | `json`       | 必須是有效的 JSON                        |
  | `xml`        | 標籤必須成對，HTML 會存成純文字          |
  | `css`        | 大括號必須成對                           |
  | `base64`     | 標準 Base64，可以有 `data:…;base64,` 開頭 |
  | `javascript` | 不檢查語法                               |

  HTML、CSS 等內容本身也是純文字，可以用 `text` 存入，但只會當成文字。
- `logo` 可省略。`size`（圖片邊長）預設 512，`logoSize` 預設是 `size` 的 78%，最大都是 1024。
- `background` 是背景顏色，接受任何 CSS 顏色，預設 `#2f5bff`。`gradient` 預設 `true`，有光影和 logo 陰影；設成 `false` 就是純色，檔案會小很多。
- `encode()` 回傳圖片陣列。預設尺寸每張約可放 192 KB 壓縮後的內容，與 logo 大小無關，超過就拆開並在右下角標上 `1/2`、`2/2`，最多 99 張。想減少張數可調大 `size`。
- `author`（作者）與 `projurl`（專案網址）必填，缺少時不會產生圖片。兩者與建立時間會寫入 PNG 標準的文字欄位，用 `await MASCOT.info(blob)` 讀取。專案網址在 PNG 裡的欄位名稱是標準的 `Source`。
- 作者的時區（例如 `Asia/Taipei`）會自動取自產生圖片的電腦，寫入 `Time Zone` 欄位，用 `info()` 的 `timezone` 讀取。它會公開大概的所在地區；較早的圖片沒有這個欄位，會是空字串。
- `await MASCOT.usage(blobs)` 回傳 `{ used, total }`：壓縮後的內容大小與最多可放的大小，單位是 byte，多張時是合計。網頁會顯示在圖片下方。
- `projurl` 的網域會以黑底白字印在圖片最上方。它和作者一樣只是標示，任何人都能填寫。
- `projurl` 的網域也會寫進 meta 的 `Domain` 欄位。`await MASCOT.elsewhere(blobs)` 會比對目前網頁的網域：相同時回傳 `null`，不同時回傳該網域的網址，由網頁決定是否前往。`file://` 與 `localhost` 不比對。回傳的網址來自圖片，任何人都能填寫，所以自動前往之前，請先確認 `url.host` 是你信任的網域。`decode()` 本身不受影響，所以這不是保護機制。
- 內容一律當成文字，不會執行，也不需要在 CSP 允許 `'unsafe-eval'`。
- 作者最多 60 個字，換行與改變文字方向的字元會換成空格。專案網址要用 `https://`，只有 `localhost` 可以使用 `http://`。
- 內容上限是 20 MB，單張圖片檔上限是 8 MB。專案網址不能包含帳號或密碼；`?` 後面的參數會公開。
- 多張圖片的檔名是「`name`（預設 `mascot`）-代號-第幾張.png」，用 `blob.name` 取得。第一張的 meta 欄位 `Parts` 記錄其他張的檔名，請不要改名，並放在同一個資料夾。
- `await MASCOT.zip(files)` 把多張圖片打包成一個 ZIP 檔案，檔名是「`name`-代號.zip」。
- `await MASCOT.load('第一張.png')` 會用 `Promise.all` 同時下載整組圖片，再交給 `decode()`。只接受同資料夾的 PNG 檔名，不會連到其他網站。也可以傳入使用者選的第一張檔案：`MASCOT.load(file, { folder: 'images/', onProgress: (done, total) => {} })`，`folder` 預設是網頁所在的資料夾。
- `decode()` 接受一張或多張，順序不拘，但同一組要全部傳入。
- 使用圖檔當 `logo` 時，網頁要透過 http(s) 開啟，否則瀏覽器不允許讀取。

## 使用限制

- **只適合放在自己的網站**：無法從圖片得知是誰做的，也擋不住偽造。網頁應只載入同一個網站上、檔名固定的圖片。
- **出處只是標示**：任何人都能修改或刪除，不能證明作者。它會公開在圖片裡，不要填個資。有些網站會清除這類資訊。
- **唯讀不等於保密**：圖片沒有加密，任何人都能讀出內容。
- **不要執行圖片裡的內容**：不要用 `eval` 或 `innerHTML` 處理讀出的文字，請用 `textContent` 顯示。否則等於讓陌生人在你的網站執行程式（XSS）。
- **唯讀不等於防偽**：它能避免內容被隨手改掉，但別人仍然可以讀出內容、修改後再產生一張新的圖片。請以你自己網站上的那一張為準。
- 圖片被通訊軟體或網站重新壓縮後，就無法讀回。外觀和一般圖片一樣，請提醒收到的人不要轉檔。

## 讓別人查證出處

欄位可以被改寫，所以要讓人能到**你控制的地方**核對：

1. 作者填固定使用的名稱，專案網址填你自己的網站或 GitHub 頁面，不要填短網址。
2. 發布圖片時，在那個頁面列出每張圖的 SHA-256 指紋：`shasum -a 256 mascot*.png`
3. 收到圖片的人自行計算指紋，與你公布的比對。相同就代表檔案和你發布的完全一樣。

查證時要自己找到作者的官方網站，不要只相信圖片裡的網址，因為偽造者可以填自己的假網站。
