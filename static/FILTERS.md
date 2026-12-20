# Poji launcher · 滤镜开发文档

滤镜模式作用在**对话页的主画面**（`#stage`：背景、角色立绘、对话框、舞台 OSD）上，不影响顶栏、侧栏和滤镜面板本身。内置 8 个预设，支持上传 `.json` / `.js` / `.css` 三种自定义滤镜。

- 内置滤镜实现：`static/js/filters.js`（逻辑）+ `static/css/filters.css`（画面叠加层）
- 内置滤镜：CRT 显像管、老胶卷、VCD 录像、清新日系、赛博霓虹、黑白纪实、暖阳电影、梦幻柔光
- 自定义滤镜示例：`examples/filters/`
- 上传入口：顶栏“滤镜” → “上传自定义滤镜”
- 本文档在应用内可通过滤镜面板的“开发文档”打开（`/FILTERS.md`）

> 安全提示：`.json` 里的 `overlayHtml` 会作为 HTML 插入，`.js` / `.json` 里的脚本会以页面的权限直接运行；`.css` 也没有强隔离。请只上传你自己写的或完全信任的滤镜文件。滤镜文件只保存在当前浏览器的 `localStorage`，不会上传到服务器。

---

## 1. 三种自定义滤镜

| 上传文件 | 适合 | 能力 |
|---|---|---|
| `.json` | 不写 JS 的声明式滤镜 | `filter` CSS 滤镜字符串、`css` 样式、`overlayHtml` 叠加 HTML、可选 `js` 片段 |
| `.js` | 需要动画/Canvas/计时器的滤镜 | 完整的 `filter`、`css`、`overlayHtml`、`mount` / `unmount`、`ctx` API |
| `.css` | 纯 CSS 滤镜 | 注入 CSS；使用通用类 `.stage.pf-custom`、`.filter-fx`、`.fx-*` 和 `--pf-i` |

上传后滤镜会保存到 `localStorage` 的 `poji.filter.custom`，下次打开页面仍然存在；当前启用状态保存在 `poji.filter`。每个自定义滤镜文件最大 256 KB，最多保存 40 个。

### 1.1 文件放哪里？
直接把示例文件拖到上传入口，或把文件保存到任意位置后从上传按钮选择：

```text
examples/filters/retro-frame.json   JSON 声明式示例（暖色相框）
examples/filters/neon-rain.js       JS + Canvas 示例（霓虹雨）
examples/filters/vhs.css            CSS-only 示例（VHS 录像）
```

---

## 2. 画面与叠加层结构

滤镜启用后，`#stage` 会得到这些类名/变量：

```html
<section class="stage is-upper pf-on pf-crt" style="filter: contrast(1.128) saturate(1.272) brightness(1.024); --pf-i: 0.8;">
  <!-- 舞台原有内容 -->
  <div class="stage-bg">…</div>
  <div class="character-layer">…</div>
  <div class="dialogue-panel">…</div>

  <!-- filters.js 自动创建，位于舞台最上层，pointer-events: none -->
  <div class="filter-fx" id="filterFx" aria-hidden="true">
    <div class="fx-layer fx-bloom"></div>
    <div class="fx-layer fx-leak"></div>
    <div class="fx-layer fx-chroma"></div>
    <div class="fx-layer fx-sweep"></div>
    <div class="fx-layer fx-scanlines"></div>
    <div class="fx-layer fx-interlace"></div>
    <div class="fx-layer fx-grain"></div>
    <div class="fx-layer fx-flicker"></div>
    <div class="fx-layer fx-scratches"></div>
    <div class="fx-layer fx-dust"></div>
    <div class="fx-layer fx-vcd-tracking"></div>
    <div class="fx-layer fx-vcd-noise"></div>
    <div class="fx-layer fx-frame"></div>
    <div class="fx-layer fx-vcd">…PLAY / SP / 时间戳…</div>
    <div class="fx-custom" id="filterCustomLayer"></div>
  </div>
</section>
```

- `.pf-on`：滤镜开启。
- `.pf-custom`：当前是自定义滤镜（`.json` / `.js` / `.css` 都会加）。
- `.pf-<id>`：当前滤镜 id；内置如 `.pf-crt`、`.pf-film`、`.pf-vcd`，自定义如 id 为 `starfall` 时为 `.pf-starfall`。id 非法字符会被转成 `-`；冲突时自动追加 `-2`、`-3`。**推荐在自定义 CSS 中优先使用 `.stage.pf-custom`**，避免 id 重命名导致样式失效。
- `--pf-i`：当前强度 0–1（面板 0–100% 换算）。CSS 可以用 `opacity: calc(var(--pf-i) * .6)`，JS 的 `ctx.intensity` / `onIntensity` 也能拿到。
- 所有内置 `.fx-*` 图层默认 `opacity: 0`，由 `.stage.pf-<id> .fx-*` 规则开启；自定义滤镜可以复用、隐藏或改样式。
- 叠加层在舞台之上，但 `pointer-events: none`，不会阻挡对话按钮、角色拖动或位置编辑。

内置滤镜的 CSS 在 `static/css/filters.css`；可直接查看各预设如何组合 `.fx-*` 图层。自定义滤镜的 `css` 会以 `<style id="pojiFilterStyle">` 注入，**只在该滤镜处于激活状态时存在**，切换/关闭/删除后自动移除。

---

## 3. JSON 声明式滤镜

上传一个 `.json` 文件，顶层是一个对象：

```json
{
  "id": "retro-frame",
  "name": "复古相框",
  "tag": "自定义",
  "description": "暖色旧相框 + 轻微漏光 + 颗粒",
  "author": "your-name",
  "version": "1.0.0",
  "filter": "sepia(calc({i} * 0.42)) contrast(calc(1 + {i} * 0.1))",
  "css": ".stage.pf-retro-frame .fx-frame { opacity: calc(var(--pf-i) * .92); }",
  "overlayHtml": "<div class=\"retro-frame__stamp\">POJI · 1987</div>",
  "js": "const el = ctx.customLayer.querySelector('.retro-frame__stamp'); let n = 0; const id = setInterval(() => { el.textContent = `POJI · 198${n++ % 10}`; }, 900); return () => clearInterval(id);"
}
```

| 字段 | 类型 | 说明 |
|---|---|---|
| `id` | string | 唯一标识；建议小写字母/数字/`-`/`_`。省略时用文件名生成。与内置或已上传滤镜冲突时会自动加后缀。 |
| `name` | string | 面板显示名称；省略用文件名。 |
| `tag` | string | 标签，如 `复古`、`现代`、`自定义`（第一行小字显示）。 |
| `description` | string | 卡片/标题提示里的简短说明。 |
| `author` / `version` | string | 可选，仅供记录。 |
| `filter` | string | 应用到 `#stage` 的 CSS `filter` 字符串。`{i}` 会替换为 0–1 的强度值（也支持 `{{i}}`、`{intensity}`）；支持 `calc()`，例如 `sepia(calc({i} * 0.42))`。不写则不改变底图滤镜。 |
| `css` | string | 注入页面的 CSS；`<style id="pojiFilterStyle">`，只在当前滤镜激活时存在。 |
| `overlayHtml` | string | 插入到 `#filterCustomLayer` 的 HTML（可放徽标、文字、装饰元素）。只信任你自己的内容。 |
| `js` | string | 可选；作为 `mount` 函数体执行，`ctx` 为下方 API；可 `return` 清理函数，也可以调用 `ctx.onCleanup(fn)`。 |

`js` 示例（计时器 + 清理）：

```json
{
  "id": "blink-badge",
  "name": "闪烁角标",
  "tag": "自定义",
  "overlayHtml": "<div class=\"my-badge\">LIVE</div>",
  "css": ".my-badge { position:absolute; top:48px; right:18px; padding:3px 7px; border-radius:4px; background:#e33; color:#fff; font:700 9px monospace; }",
  "js": "const el = ctx.customLayer.querySelector('.my-badge'); let on = true; const t = setInterval(() => { on = !on; el.style.opacity = on ? '1' : '.35'; }, 600); ctx.onIntensity((i) => { el.style.transform = `scale(${.8 + i * .3})`; }); return () => clearInterval(t);"
}
```

> JSON 里的 `js` 只能是**单个函数体**，不能写 `export` / `import`；需要模块化、Canvas、`requestAnimationFrame` 等复杂逻辑时请用 `.js` 文件。

---

## 4. JS 滤镜文件

`.js` 文件本身是一个**函数体**，必须 `return` 一个滤镜定义对象（不是 `export default`）：

```js
// my-filter.js
return {
  id: 'my-filter',
  name: '我的滤镜',
  tag: '自定义',
  description: '一句话说明',
  author: 'you',
  version: '1.0.0',

  // 可选：CSS filter；也可以写成函数 (intensity) => 'contrast(1.1)'
  filter: (i) => `contrast(${(1 + 0.12 * i).toFixed(3)})`,

  // 可选：注入 CSS，可复用 .filter-fx / .fx-* / --pf-i
  css: `.stage.pf-my-filter .fx-vignette { opacity: calc(var(--pf-i) * .7); }`,

  // 可选：叠加 HTML（插入 #filterCustomLayer）
  overlayHtml: '<div class="my-badge">LIVE</div>',

  // 可选：进入滤镜时执行；返回的函数或 ctx.onCleanup 注册的函数会在切换/关闭时执行
  mount(ctx) {
    const badge = ctx.customLayer.querySelector('.my-badge');
    let n = 0;
    const timer = setInterval(() => { badge.textContent = `LIVE ${++n}`; }, 1000);
    ctx.onIntensity((i) => { badge.style.opacity = String(0.35 + i * 0.65); });
    return () => clearInterval(timer);
  },

  // 可选：离开滤镜时执行
  unmount(ctx) { /* ... */ },
};
```

- `filter` 可以是字符串（同样支持 `{i}`）或函数 `(t) => string`；函数在进入及强度变化时调用。
- `mount(ctx)`：初始化动画/监听器；返回清理函数（或使用 `ctx.onCleanup`）。
- `ctx.onIntensity(fn)`：强度滑块变化时调用，参数 0–1；不需要重新挂载。
- `unmount(ctx)`：可选；在 `mount` 的清理之后执行。
- `css` / `overlayHtml` 与 JSON 相同。
- 不允许使用 `import` / `export`；文件被 `new Function('"use strict"; ...')` 执行；`return` 必须在顶层。

更完整的 Canvas 动画示例见 [`examples/filters/neon-rain.js`](examples/filters/neon-rain.js)。

---

## 5. CSS-only 滤镜

上传 `.css` 文件即可，不用写 JS/JSON。因为只注入**当前激活**的滤镜 CSS，所以可以直接使用通用类：

```css
/* 目标：.stage.pf-custom */
.stage.pf-custom .fx-scanlines {
  opacity: calc(var(--pf-i, .8) * .55);
  background: repeating-linear-gradient(0deg, rgba(3, 13, 16, .6) 0 1px, transparent 1px 3px);
  mix-blend-mode: multiply;
}
.stage.pf-custom .fx-vignette { opacity: calc(var(--pf-i, .8) * .72); }
.stage.pf-custom .fx-custom::before {
  content: 'VHS  SP';
  position: absolute; top: 48px; left: 18px;
  color: #e9fff2; font: 700 12px Consolas, monospace;
}
```

- 通用类：`.stage.pf-custom`（舞台）、`.filter-fx`（叠加根）、`.fx-custom`（空的自定义层，适合 `::before` / `::after`）。
- 内置叠加层：`.fx-scanlines`、`.fx-interlace`、`.fx-grain`、`.fx-vignette`、`.fx-chroma`、`.fx-bloom`、`.fx-leak`、`.fx-sweep`、`.fx-flicker`、`.fx-frame`、`.fx-scratches`、`.fx-dust`、`.fx-vcd`、`.fx-vcd-tracking`、`.fx-vcd-noise`。
- 可用 `--pf-i`（0–1 强度）控制透明度；文件本身没有 `filter` 字段，所以底图滤镜需通过 `filter` 属性（CSS `filter`）加在 `.stage.pf-custom` 上：
  ```css
  .stage.pf-custom { filter: sepia(calc(var(--pf-i, .8) * .35)) contrast(1.08); }
  ```
  注意：这会覆盖掉舞台原本的滤镜；若想同时保留 JS 的 `filter`，建议用 JSON/JS 的 `filter` 字段。
- 完整示例见 [`examples/filters/vhs.css`](examples/filters/vhs.css)。

---

## 6. 运行时 API（`ctx`）

`mount(ctx)` 和 JSON `js` 片段收到同一个对象：

| 成员 | 说明 |
|---|---|
| `ctx.stage` | 主画面元素 `#stage`。 |
| `ctx.overlay` | 叠加层根元素 `.filter-fx`。 |
| `ctx.customLayer` | `#filterCustomLayer`，放自定义 DOM/Canvas 的容器（位于内置层之上）。 |
| `ctx.filterId` / `ctx.name` | 当前滤镜 id / 名称。 |
| `ctx.intensity` | 当前强度 0–1（初始值）。 |
| `ctx.setFilter(css)` | 直接设置 `stage.style.filter`。若同时定义了 `filter` 字段，强度变化时会重新按字段计算覆盖。 |
| `ctx.setVar(name, value)` | 在 stage 上设置 CSS 自定义属性，例如 `ctx.setVar('--my-glow', '1')`。 |
| `ctx.addStyle(css)` | 注入一段临时样式；离开时移除。 |
| `ctx.addClass(name)` | 给 stage 加类；离开时移除。 |
| `ctx.removeClass(name)` | 移除 stage 类。 |
| `ctx.onCleanup(fn)` | 注册清理函数（切滤镜/关闭/删除/刷新前调用）。 |
| `ctx.onIntensity(fn)` | 注册强度变化回调 `fn(0..1)`。 |
| `ctx.createElement(tag, className, html)` | 创建元素并追加到 `customLayer`；离开时自动移除。 |
| `ctx.random()` / `ctx.now()` | 随机数 / 时间戳快捷方法。 |

注意：`ctx.createElement` 会**自动注册清理**；`ctx.addStyle` 也是如此；自己创建的 `setInterval` / `requestAnimationFrame` / 事件监听器请务必用 `onCleanup` 或 `return () => {...}` 清理，否则切换滤镜后会继续占用资源。`ctx.overlay` / `customLayer` 的父级与 stage 都是 `pointer-events: none`，不要试图在滤镜里接收点击。

### 6.1 进入/退出顺序

进入一个滤镜时：

1. 清理上一个滤镜：运行清理函数、移除注入的 `<style>`、清空 `customLayer`、移除 stage 的 `pf-*` 类与内联 `filter`/`--pf-i`、停止 VCD 时钟。
2. 给 stage 加 `.pf-on`、`.pf-custom`（自定义时）、`.pf-<id>`，设置 `--pf-i` 和 `filter`。
3. 注入 `css`（如果有）；清空/注入 `overlayHtml`；启动 VCD 时钟（仅内置 VCD）。
4. 调用 `mount(ctx)` / JSON `js`；随后可调用 `unmount`。

切换滤镜、关闭开关、删除自定义滤镜、页面卸载/刷新时执行清理。`mount` 抛错会记录到 Console、弹出错误提示、关闭滤镜效果，但**不会删除**已保存的自定义滤镜文件，方便修正后重新上传或删除。

---

## 7. 自定义滤镜的存储、上传与限制

- 上传：滤镜面板 → “上传自定义滤镜”，支持 `.json` / `.js` / `.css`；单个文件最大 **256 KB**；最多 **40** 个自定义滤镜。
- 存储：`localStorage`：
  - `poji.filter.custom`：自定义滤镜定义/源码；
  - `poji.filter`：当前开关、选中的预设 id、强度。
  - 只存在当前浏览器；换浏览器/清站点数据后需要重新上传文件。把源文件放在 `examples/filters/` 或你自己的仓库里最稳妥。
- 上传后自动选中并启用；选择“我的自定义滤镜”列表里的条目可再次应用；“×”删除。
- id 冲突会自动加后缀；建议给自己的滤镜起唯一的 id，或 CSS 里用通用 `.stage.pf-custom`。
- JSON/JS 的 `css`、`overlayHtml`、脚本都是**未沙箱**的本地代码；不要上传不可信文件，也不要在 `overlayHtml` 中放外部脚本/内联事件依赖。
- 滤镜面板/顶栏/侧栏不会被滤镜影响；只作用于 `#stage`。
- 重置所有滤镜状态：在浏览器控制台执行：
  ```js
  localStorage.removeItem('poji.filter');
  localStorage.removeItem('poji.filter.custom');
  location.reload();
  ```

---

## 8. 调试

- 浏览器 F12 Console：上传失败、JSON 解析、JS 语法、`mount` 报错都会打印原因并弹 toast。
- 面板里的“开发文档”打开 `/FILTERS.md`；示例文件在 `examples/filters/`。
- 在 Console 里可调用：
  ```js
  PojiFilters.getState()   // { enabled, preset, intensity }
  PojiFilters.getCustom()  // 自定义滤镜列表
  PojiFilters.presets      // 内置预设列表
  PojiFilters.apply()      // 重新应用
  PojiFilters.open() / PojiFilters.close()
  ```
- 常见问题：
  - **滤镜没有出现**：确认“启用滤镜”打开、已选中卡片、当前是“对话”页（滤镜作用于主画面）；检查 Console 是否有 `mount` 错误；检查 `#filterFx` 是否存在。
  - **自定义 CSS 不生效**：优先用 `.stage.pf-custom ...`，不要只写 `.my-filter`；检查是否被内置层的 `opacity: 0` 覆盖，需要显式设置 opacity。
  - **JS 上传报错**：`.js` 必须是“函数体 + `return 对象`”，不是 `export default`；不要写 `import`。
  - **动画切换后还在跑**：检查 `setInterval` / `requestAnimationFrame` / `addEventListener` 是否清理。
  - **缩放/拖动位置冲突**：滤镜叠加层是 `pointer-events: none`；如果自定义样式把它改成了可点击，请恢复；自定义元素也不要设置 `pointer-events: auto`。
  - **性能**：优先用 CSS `transform`/`opacity`/背景渐变；Canvas 控制像素比（建议不超过 `devicePixelRatio` 1 倍）；避免大范围 `filter: blur()`；在 `prefers-reduced-motion` 下可减少动画。
  - **VCD 时间戳**：仅内置 `vcd` 的 OSD 自动更新；自定义滤镜请用 `setInterval` + 清理自行实现。

---

## 9. 内置图层与预设参考

| 图层/类 | 典型用途 | 内置启用它的预设 |
|---|---|---|
| `.fx-scanlines` | 扫描线 | CRT、VCD、胶片（很淡）、赛博/黑白/梦幻（很淡） |
| `.fx-interlace` | 隔行细线 | CRT、VCD |
| `.fx-grain` | 噪点颗粒 | 胶片、CRT、VCD、黑白、暖阳、梦幻、赛博 |
| `.fx-vignette` | 暗角 | 全部复古、现代（强度不同） |
| `.fx-chroma` | 左右红青色散 | CRT、VCD、赛博 |
| `.fx-bloom` | 柔光/空气感 | 清新、暖阳、梦幻、赛博、胶片 |
| `.fx-leak` | 漏光 | 胶片、暖阳、梦幻 |
| `.fx-sweep` | 滚动亮带 | CRT、VCD |
| `.fx-flicker` | 亮度闪烁 | CRT、胶片、黑白 |
| `.fx-frame` | 画框/胶片边框 | 胶片、黑白、暖阳、自定义 |
| `.fx-scratches` | 划痕 | 胶片 |
| `.fx-dust` | 灰尘/颗粒点 | 胶片 |
| `.fx-vcd` | PLAY/SP/日期时间 OSD | VCD |
| `.fx-vcd-tracking` / `.fx-vcd-noise` | 追踪带/横向噪声 | VCD |
| `.fx-custom` | 自定义 HTML/伪元素层 | 自定义滤镜 |

内置预设 class：`.pf-crt`、`.pf-film`、`.pf-vcd`、`.pf-fresh`、`.pf-cyber`、`.pf-mono`、`.pf-warm`、`.pf-dream`。对应 JS 定义在 `static/js/filters.js` 顶部 `BUILTINS`，CSS 在 `static/css/filters.css` 的 `preset-specific layer strengths` 段落。

---

## 10. 示例文件清单

| 文件 | 类型 | 演示内容 |
|---|---|---|
| [`examples/filters/retro-frame.json`](examples/filters/retro-frame.json) | JSON | `filter` + `{i}`、CSS 复用 `.fx-*`、`overlayHtml` |
| [`examples/filters/neon-rain.js`](examples/filters/neon-rain.js) | JS | Canvas 雨丝动画、`ctx.createElement`、`onIntensity`、清理函数 |
| [`examples/filters/vhs.css`](examples/filters/vhs.css) | CSS | `.pf-custom`、内置层重写、`::before/::after` 伪元素 OSD |

在滤镜面板点“上传自定义滤镜”，选择其中一个文件即可立即试用。开发自己的滤镜时，建议先复制最接近的示例改写，再逐步加 CSS/JS。
