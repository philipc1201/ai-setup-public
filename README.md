# AI Setup

一套畀 Claude Code 同 Codex 共用嘅工作協議、角色同 skills。預設用廣東話及香港繁體中文溝通。你可以先改 [工作協議](agreement/AGENTS.md) 嘅語言、分工同權限偏好，再安裝。

**安裝前先預覽。** `--apply` 會整份取代同名檔案，包括 `~/.claude/CLAUDE.md` 同 `~/.codex/AGENTS.md`。原檔會先備份，內容唔會自動合併。如果你已經有自己嘅規則，建議先試裝，再將需要嘅規則整合到源檔。

## 第一次使用

需要 Python 3.11 或以上。同步程式只用標準庫，唔會下載套件、登入帳戶或呼叫模型。下列指令喺解壓後包含 `sync.py` 嘅目錄執行。macOS 或 Linux 可將 `python` 換成 `python3`，Windows 亦可用 `py -3`。

### 1. 隔離試裝

以下指令適用於 PowerShell、bash 同 zsh。先確認當前目錄冇同名嘅 `.local-preview`，或者改用另一個空目錄。

```sh
python --version
python -X utf8 -m unittest discover -s tests
python -X utf8 sync.py --home .local-preview
python -X utf8 sync.py --home .local-preview --apply
python -X utf8 sync.py --home .local-preview
```

最後一次應該顯示 `Everything is already in sync.`。可以打開 `.local-preview/.codex/AGENTS.md` 同 `.local-preview/.ai-dev-workflow/CATALOG-INDEX.md` 檢查內容。試裝檔案會指向試裝目錄，唔好直接搬去正式環境。

### 2. 揀設定，再正式安裝

先睇 [角色設定](agents/) 同 [工作協議](agreement/AGENTS.md)。保留 `{{STATE}}`，同步時會自動填入目標目錄。只有第一行預覽符合預期，先執行第二行。

```sh
python -X utf8 sync.py
python -X utf8 sync.py --apply
python -X utf8 sync.py
```

重新開啟 Claude Code 或 Codex 對話，檢查全局指示及角色。安裝程式會同時寫入兩邊嘅設定目錄，即使只裝咗其中一個程式。佢唔會修改 Codex 嘅 `config.toml`、MCP、plugin、Git 設定或登入資料。

## 會寫入邊度？

`~` 代表你嘅使用者主目錄。試裝時就係 `--home` 指定嘅目錄。

| 內容 | 安裝位置 |
|---|---|
| 工作協議 | `~/.codex/AGENTS.md` 同 `~/.ai-dev-workflow/global/AGENTS.md` |
| Claude 引用共用協議嘅指令 | `~/.claude/CLAUDE.md` |
| 每邊三個角色 | `~/.claude/agents/` 同 `~/.codex/agents/` |
| 唯一全局 skill [grilling](skills/grilling/SKILL.md) | `~/.claude/skills/grilling/` 同 `~/.agents/skills/grilling/` |
| [30 個按需要讀取嘅 skills](catalog-local/) | `~/.ai-dev-workflow/catalog/` |
| 按實際檔案生成嘅索引 | `~/.ai-dev-workflow/CATALOG-INDEX.md` |

同步只新增或更新計劃內嘅檔案，唔會自動刪走舊檔案。已存在嘅其他 catalog skills 亦會列入索引。內附嘅 [catalog-sources.json](catalog-sources.json) 係空清單，安裝毋須私人 catalog、額外 repo 或備份 ZIP。

## 備份同還原

每次取代檔案前，程式會將原檔按相對路徑保存到 `~/.ai-dev-workflow/backups/sync-日期-時間-隨機碼/`。首次新增嘅檔案冇舊版本。保留預覽嘅 `create` 同 `replace` 清單，方便還原。

1. 關閉受影響嘅對話，揀返今次安裝嘅備份目錄。先保存安裝後自己做過嘅改動。
2. 按相對路徑複製原檔返主目錄。例如將備份入面嘅 `.codex/AGENTS.md` 複製返 `~/.codex/AGENTS.md`。Claude 嘅引用檔同共用協議要一併核對。
3. 要撤銷首次安裝，只移走清單上確認由今次新增嘅檔案。保留原有設定、其他 skills 同備份，避免整個刪除共用目錄。
4. 開新對話驗證。下次同步會再套用源檔，長期修改請先更新源檔。

## 分工同可選工具

| 用途 | Claude | Codex |
|---|---|---|
| 主對話 | 使用者選擇 | 使用者選擇 |
| 實作 | `pw-worker-opus` | `pw-worker-sol` |
| 簡單任務 | `pw-worker` | `pw-worker` |
| 獨立覆核 | `pw-reviewer` | `pw-reviewer` |

模型供應視乎帳戶。Codex 兩個 worker 預設用 `gpt-6.2-sol` 同 `gpt-6-luna`，可改 [角色檔](agents/codex/) 再同步。Reviewer 冇固定 Codex 模型，全局 subagent 預設或調用參數可能影響繼承。Codex Reviewer 靠指示保持唯讀，需要系統限制時用 `codex --sandbox read-only`。

## 環境與測試範圍

| 平台 | 核心同步測試 | 備註 |
|---|---|---|
| Windows | Python 3.11、3.14 | 包括預覽、備份、還原、重跑同步 |
| Ubuntu（WSL） | Python 3.14 | 使用獨立 Linux 主目錄 |
| macOS | 未實測 | 可先用 `python3` 隔離試裝 |

Python 3.11 係最低測試版本。Python 3.12、3.13 同原生 macOS 尚未逐一驗證。測試範圍唔包括你嘅帳戶模型供應、每個付費服務或第三方工具嘅所有版本。

### 模型同角色

如果帳戶冇提供預設模型，先喺平台選擇可用嘅主模型。檢查 [Codex 角色](agents/codex/) 或 [Claude 角色](agents/claude/) 入面嘅 `model`，將不可用嘅型號換成帳戶支援嘅識別碼。保留 Reviewer 嘅繼承設定。先預覽差異，再同步同開新對話。如果要自訂預設型號，記得同步更新 `tests/test_sync.py` 入面針對發行版型號嘅測試。安裝程式唔會代你開通模型。

### Context7 文件查詢

使用 [Context7 CLI](https://github.com/upstash/context7) 需要 Node.js、npm 同網絡。以下首行會全局安裝 CLI，第二行會登入。查詢會送往服務供應商，唔好喺問題加入密鑰或私人資料。

```sh
npm install -g ctx7
ctx7 login
ctx7 --version
ctx7 whoami
ctx7 library react "useEffect cleanup"
```

揀返結果入面合適嘅 library ID，再用 `ctx7 docs <libraryId> "useEffect cleanup"` 查文件。唔打算用呢項服務，可以先改 [工作協議](agreement/AGENTS.md) 嘅文件查詢規則。安裝 AI Setup 本身唔需要登入。

### 按需要安裝嘅工具

只使用文字指引可以略過呢節。以下套件只喺執行相應腳本時先需要。先喺工作專案建立虛擬環境，例如 `python -m venv .venv`，啟用後只安裝需要嘅套件。Windows PowerShell 用 `.\.venv\Scripts\Activate.ps1`，bash 或 zsh 用 `source .venv/bin/activate`。

| Skill | 額外要求 |
|---|---|
| [網站文案研究](catalog-local/zh-hk-website-copy/SKILL.md) | `python -m pip install requests beautifulsoup4`。抓取前確認網站規則同授權。 |
| [廣告研究](catalog-local/zh-hk-ad-copy/SKILL.md) | `python -m pip install requests`。用 Apify 先需要 `APIFY_TOKEN`，只放環境變數。 |
| [海報排字](catalog-local/zh-hk-ad-poster/engine/README.md) | Chrome 或 Edge、中文字體。疊加 logo 需要 `python -m pip install Pillow`。可設定 `POSTER_BROWSER` 及 `POSTER_FONTS_DIR`。 |
| [網頁檢查](catalog-local/playwright-check/SKILL.md) | Node.js、Playwright 同 Chromium。首次安裝步驟見指引。 |
| [圖片及短片](catalog-local/image-gen-cli/SKILL.md) | 使用已獲授權嘅 Higgsfield CLI 或 Codex 圖像功能。個別影音檢查需要 FFmpeg。 |
| [講者影片](catalog-local/talking-head-recut/SKILL.md) | Bash、Node.js、npm、HyperFrames CLI、Chrome、FFmpeg 同 ffprobe。按需要使用 Whisper 或自備字幕。GSAP 由使用者另行取得，詳見指引。 |

使用第三方服務前，先確認當前方案、實際報價、用量上限、資料上傳範圍同使用權。部分報價指令亦會上傳檔案。未有授權時只做本機準備。費用同功能以服務供應商當時資料為準，唔好將舊例子當報價。

### 自訂來源同安裝邊界

只加入自己信任、已檢查嘅來源。每項用 `path` 指向絕對路徑或 `~/` 開頭嘅資料夾，`skills` 係名稱清單。名稱只接受小寫英文字母、數字同單個連字號，最多 64 字，唔可以同內附 skill 重名。來源檔案會複製到 catalog，請先移走私密資料。唔好提交自己嘅來源設定。

同步會拒絕連結目錄、junction、共用硬連結檔案同不合法嘅目的地。現有 dotfiles 如果用連結管理，先用獨立空目錄試裝，再手動整合。避免同步期間由其他程式改動安裝目錄。同步唔係交易式操作。如果中途停止，訊息會列出完成、未完成同備份位置，請先核對再按備份還原。

## 授權

原創部分見 [MIT License](LICENSE)。第三方素材保留各自授權同署名，包括 [grilling](skills/grilling/_UPSTREAM_LICENSES/NOTICE.txt)、[ponytail](catalog-local/ponytail/NOTICE.txt)、[Higgsfield](catalog-local/generative-media-higgsfield/LICENSES.txt) 、[網頁檢查捲動取樣](catalog-local/playwright-check/NOTICE.txt) 同 [影片模板、字體及外部 GSAP 說明](catalog-local/talking-head-recut/NOTICE.md)。分享衍生版本時請保留相關聲明，唔好加入個人備份、帳戶資料或客戶素材。
