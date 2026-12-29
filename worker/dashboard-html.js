// Self-contained HTML/CSS/JS analytics dashboard for CodexHost (served at GET /dashboard).

export function renderDashboardHtml({ authenticated, configured, relayAdminUrl = "" }) {
  const safeRelayAdminUrl = authenticated && typeof relayAdminUrl === "string" ? relayAdminUrl : "";
  return `<!doctype html>
<html lang="zh-CN">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <meta name="robots" content="noindex,nofollow" />
  <title>CodexHost Analytics Dashboard</title>
  <style>
    :root {
      --bg: #f6f8fa;
      --surface: #ffffff;
      --surface-muted: #f0f3f6;
      --surface-elev: rgba(255, 255, 255, 0.94);
      --border: #d8dee4;
      --border-soft: rgba(31, 35, 40, 0.08);
      --text: #1f2328;
      --muted: #59636e;
      --accent: #0969da;
      --accent-soft: rgba(9, 105, 218, 0.12);
      --green: #1a7f37;
      --green-soft: rgba(26, 127, 55, 0.14);
      --purple: #8250df;
      --purple-soft: rgba(130, 80, 223, 0.14);
      --amber: #bf8700;
      --amber-soft: rgba(191, 135, 0, 0.14);
      --cyan: #0e7490;
      --cyan-soft: rgba(14, 116, 144, 0.14);
      --danger: #cf222e;
      --danger-soft: rgba(207, 34, 46, 0.12);
      --radius: 13px;
      --shadow: 0 1px 2px rgba(31, 35, 40, 0.04), 0 4px 12px -8px rgba(31, 35, 40, 0.08);
      --tooltip-bg: rgba(20, 24, 31, 0.95);
      --tooltip-text: #f0f6fc;
    }
    @media (prefers-color-scheme: dark) {
      :root:not([data-theme="light"]) {
        --bg: #0b0f14;
        --surface: #131922;
        --surface-muted: #1b2330;
        --surface-elev: rgba(19, 25, 34, 0.9);
        --border: #273140;
        --border-soft: rgba(240, 246, 252, 0.07);
        --text: #e6edf3;
        --muted: #8b949e;
        --accent: #58a6ff;
        --accent-soft: rgba(88, 166, 255, 0.16);
        --green: #3fb950;
        --green-soft: rgba(63, 185, 80, 0.16);
        --purple: #a371f7;
        --purple-soft: rgba(163, 113, 247, 0.16);
        --amber: #e3b341;
        --amber-soft: rgba(227, 179, 65, 0.16);
        --cyan: #39c5cf;
        --cyan-soft: rgba(57, 197, 207, 0.16);
        --danger: #f85149;
        --danger-soft: rgba(248, 81, 73, 0.16);
        --shadow: 0 2px 8px rgba(0, 0, 0, 0.35);
        --tooltip-bg: rgba(9, 13, 19, 0.96);
        --tooltip-text: #f0f6fc;
      }
    }
    :root[data-theme="dark"] {
      --bg: #0b0f14;
      --surface: #131922;
      --surface-muted: #1b2330;
      --surface-elev: rgba(19, 25, 34, 0.9);
      --border: #273140;
      --border-soft: rgba(240, 246, 252, 0.07);
      --text: #e6edf3;
      --muted: #8b949e;
      --accent: #58a6ff;
      --accent-soft: rgba(88, 166, 255, 0.16);
      --green: #3fb950;
      --green-soft: rgba(63, 185, 80, 0.16);
      --purple: #a371f7;
      --purple-soft: rgba(163, 113, 247, 0.16);
      --amber: #e3b341;
      --amber-soft: rgba(227, 179, 65, 0.16);
      --cyan: #39c5cf;
      --cyan-soft: rgba(57, 197, 207, 0.16);
      --danger: #f85149;
      --danger-soft: rgba(248, 81, 73, 0.16);
      --shadow: 0 2px 8px rgba(0, 0, 0, 0.35);
      --tooltip-bg: rgba(9, 13, 19, 0.96);
      --tooltip-text: #f0f6fc;
    }
    * { box-sizing: border-box; }
    html { scroll-behavior: smooth; }
    body {
      margin: 0;
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", "PingFang SC", "Noto Sans SC", sans-serif;
      background: var(--bg);
      color: var(--text);
      line-height: 1.5;
      -webkit-font-smoothing: antialiased;
    }
    .container { max-width: 1280px; margin: 0 auto; padding: 0 20px 56px; }
    .topbar-wrap {
      position: sticky; top: 0; z-index: 40;
      background: var(--surface-elev);
      backdrop-filter: blur(12px);
      -webkit-backdrop-filter: blur(12px);
      border-bottom: 1px solid var(--border-soft);
      margin: 0 -20px 18px;
      padding: 12px 20px 10px;
    }
    header {
      display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between;
      gap: 10px;
    }
    .brand { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; }
    .brand h1 { font-size: 19px; margin: 0; font-weight: 700; letter-spacing: -0.02em; }
    .console-switch {
      display: inline-flex; align-items: center; gap: 2px;
      background: var(--surface-muted); border: 1px solid var(--border);
      border-radius: 9px; padding: 2px; margin-left: 4px;
    }
    .console-switch a, .console-switch span {
      display: inline-flex; align-items: center; gap: 6px;
      padding: 4px 11px; border-radius: 7px; font-size: 12.5px; font-weight: 550;
      text-decoration: none; white-space: nowrap; transition: background 120ms, color 120ms;
    }
    .console-switch .sw-ico { font-style: normal; font-size: 13px; line-height: 1; }
    .console-switch .active {
      background: var(--surface); color: var(--text);
      box-shadow: 0 1px 2px rgba(15, 23, 42, 0.08);
    }
    .console-switch a { color: var(--muted); }
    .console-switch a:hover { color: var(--text); }
    .live-dot {
      display: inline-block; width: 7px; height: 7px; border-radius: 50%;
      background: var(--green);
      box-shadow: 0 0 0 3px var(--green-soft);
    }
    .pill {
      display: inline-flex; align-items: center; gap: 6px;
      padding: 2px 9px; border-radius: 999px; font-size: 11.5px; font-weight: 600;
      background: var(--accent-soft); color: var(--accent);
      white-space: nowrap;
    }
    .pill.ok { background: var(--green-soft); color: var(--green); }
    .pill.warn { background: var(--amber-soft); color: var(--amber); }
    .pill.neutral { background: var(--surface-muted); color: var(--muted); }
    .controls { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; }
    .seg {
      display: inline-flex; background: var(--surface-muted); border: 1px solid var(--border);
      border-radius: 8px; padding: 2px;
    }
    .seg button, .btn {
      border: 0; background: transparent; color: var(--muted); cursor: pointer;
      padding: 5px 10px; border-radius: 6px; font-size: 12.5px; font-weight: 500;
      font-family: inherit; transition: background 120ms, color 120ms;
    }
    .seg button:hover { color: var(--text); }
    .seg button.active { background: var(--accent); color: #fff; }
    .btn {
      background: var(--surface); border: 1px solid var(--border); color: var(--text);
    }
    .btn:hover { background: var(--surface-muted); }
    .btn.primary { background: var(--accent); border-color: var(--accent); color: #fff; }
    .nav-strip {
      display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between;
      gap: 8px; margin-top: 10px; padding-top: 8px; border-top: 1px solid var(--border-soft);
    }
    .nav-links { display: flex; flex-wrap: wrap; gap: 6px; }
    .nav-links a {
      text-decoration: none; color: var(--muted); font-size: 12px; font-weight: 500;
      padding: 3px 9px; border-radius: 999px; background: transparent;
      transition: background 120ms, color 120ms;
    }
    .nav-links a:hover { background: var(--surface-muted); color: var(--text); }
    .stamp { font-size: 11.5px; color: var(--muted); font-variant-numeric: tabular-nums; }

    /* KPI cards with deltas & sparklines */
    .grid-kpi {
      display: grid; grid-template-columns: repeat(auto-fit, minmax(220px, 1fr));
      gap: 12px; margin-bottom: 16px;
    }
    .grid-kpi.cols-3 {
      grid-template-columns: repeat(3, minmax(0, 1fr));
    }
    .card {
      background: var(--surface); border: 1px solid var(--border);
      border-radius: var(--radius); padding: 15px 16px; box-shadow: var(--shadow);
      min-width: 0;
    }
    .kpi-card { display: flex; flex-direction: column; gap: 4px; position: relative; overflow: hidden; }
    .kpi-top { display: flex; align-items: center; justify-content: space-between; gap: 6px; min-width: 0; }
    .kpi-label {
      font-size: 12px; color: var(--muted); font-weight: 500;
      white-space: nowrap; overflow: hidden; text-overflow: ellipsis;
    }
    .delta {
      display: inline-flex; align-items: center; gap: 2px;
      padding: 1px 6px; border-radius: 999px; font-size: 11px; font-weight: 600;
      font-variant-numeric: tabular-nums; white-space: nowrap; flex: none;
    }
    .delta.up { background: var(--green-soft); color: var(--green); }
    .delta.down { background: var(--danger-soft); color: var(--danger); }
    .delta.flat { background: var(--surface-muted); color: var(--muted); }
    .kpi-value {
      font-size: 27px; font-weight: 700; letter-spacing: -0.025em;
      line-height: 1.15; margin: 2px 0; font-variant-numeric: tabular-nums;
      white-space: nowrap;
    }
    .kpi-value.compact { font-size: 24px; }
    .kpi-sep { color: var(--muted); font-weight: 400; margin: 0 3px; font-size: 0.78em; }
    .kpi-sub { font-size: 12px; color: var(--muted); font-variant-numeric: tabular-nums; }
    .spark-wrap { margin-top: auto; padding-top: 6px; height: 40px; width: 100%; }
    .spark-wrap svg { width: 100%; height: 100%; display: block; }

    .grid-2 { display: grid; grid-template-columns: repeat(auto-fit, minmax(380px, 1fr)); gap: 14px; margin-bottom: 14px; }
    .grid-3 { display: grid; grid-template-columns: repeat(auto-fit, minmax(300px, 1fr)); gap: 14px; margin-bottom: 14px; }
    .card-title {
      display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 8px;
      margin: 0 0 12px; font-size: 14.5px; font-weight: 600;
    }
    .card-sub { font-size: 12px; color: var(--muted); font-weight: 400; }

    /* Interactive Charts */
    .chart-box { position: relative; width: 100%; }
    .chart-wrap { width: 100%; overflow: visible; }
    .chart-wrap svg { width: 100%; height: auto; display: block; cursor: crosshair; }
    .chart-tooltip {
      position: absolute; top: 8px; left: 8px; z-index: 20;
      pointer-events: none; opacity: 0;
      background: var(--tooltip-bg); color: var(--tooltip-text);
      border: 1px solid rgba(255, 255, 255, 0.12);
      border-radius: 9px; padding: 8px 10px;
      font-size: 12px; line-height: 1.45; min-width: 156px;
      box-shadow: 0 10px 26px rgba(0, 0, 0, 0.35);
      transition: opacity 90ms ease;
      font-variant-numeric: tabular-nums;
    }
    .chart-tooltip.show { opacity: 1; }
    .tt-day { font-weight: 600; margin-bottom: 5px; font-size: 12px; border-bottom: 1px solid rgba(255,255,255,0.12); padding-bottom: 4px; }
    .tt-row { display: flex; align-items: center; justify-content: space-between; gap: 12px; }
    .tt-name { display: inline-flex; align-items: center; gap: 6px; color: rgba(240,246,252,0.82); }
    .tt-val { font-weight: 600; }
    .tt-diff { font-size: 11px; margin-left: 4px; opacity: 0.85; }
    .tt-diff.up { color: #56d364; }
    .tt-diff.down { color: #ff7b72; }

    .legend { display: flex; flex-wrap: wrap; gap: 10px; font-size: 12px; color: var(--muted); margin-top: 8px; }
    .legend-item {
      display: inline-flex; align-items: center; gap: 5px; cursor: pointer;
      padding: 2px 7px; border-radius: 6px; border: 1px solid transparent;
      user-select: none; transition: opacity 120ms, background 120ms;
    }
    .legend-item:hover { background: var(--surface-muted); color: var(--text); }
    .legend-item.muted { opacity: 0.38; text-decoration: line-through; }
    .dot { display: inline-block; width: 8px; height: 8px; border-radius: 50%; flex: none; }

    /* Donut chart */
    .donut-layout { display: flex; align-items: center; gap: 18px; flex-wrap: wrap; }
    .donut-svg { width: 132px; height: 132px; flex: none; }
    .donut-legend { flex: 1; min-width: 170px; display: flex; flex-direction: column; gap: 7px; }
    .donut-row { display: flex; align-items: center; justify-content: space-between; gap: 8px; font-size: 12.5px; }
    .donut-row-l { display: inline-flex; align-items: center; gap: 7px; min-width: 0; }
    .donut-row-l span { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .donut-row-r { font-variant-numeric: tabular-nums; color: var(--muted); white-space: nowrap; }
    .donut-row-r strong { color: var(--text); margin-right: 4px; }

    /* Bars & Funnel */
    .bar-list { display: flex; flex-direction: column; gap: 9px; }
    .bar-row { display: flex; flex-direction: column; gap: 4px; }
    .bar-head { display: flex; justify-content: space-between; gap: 8px; font-size: 12.5px; }
    .bar-name { font-weight: 500; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .bar-num { color: var(--muted); font-variant-numeric: tabular-nums; white-space: nowrap; }
    .bar-track { height: 7px; border-radius: 999px; background: var(--surface-muted); overflow: hidden; }
    .bar-fill { height: 100%; border-radius: 999px; background: var(--accent); transition: width 260ms ease; }
    .bar-fill.green { background: var(--green); }
    .bar-fill.purple { background: var(--purple); }
    .bar-fill.amber { background: var(--amber); }
    .bar-fill.cyan { background: var(--cyan); }
    .bar-fill.muted { background: var(--muted); }

    .funnel-stage { display: flex; flex-direction: column; gap: 8px; }
    .funnel-step {
      display: grid; grid-template-columns: 148px 1fr 96px; align-items: center; gap: 10px;
      font-size: 12.5px;
    }
    .funnel-step-name { font-weight: 500; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
    .funnel-track {
      height: 22px; border-radius: 6px; background: var(--surface-muted); overflow: hidden;
      position: relative;
    }
    .funnel-fill {
      height: 100%; border-radius: 6px; display: flex; align-items: center;
      padding-left: 8px; font-size: 11px; font-weight: 600; color: #fff;
      min-width: 2px; transition: width 260ms ease;
    }
    .funnel-val { text-align: right; font-variant-numeric: tabular-nums; color: var(--muted); white-space: nowrap; }
    .funnel-val strong { color: var(--text); }

    .split-box { display: grid; grid-template-columns: 1fr 1fr; gap: 10px; margin-bottom: 12px; }
    .split-item { padding: 10px 12px; border-radius: 10px; background: var(--surface-muted); }
    .split-item strong { display: block; font-size: 20px; font-variant-numeric: tabular-nums; margin-top: 2px; }
    .split-bar {
      display: flex; height: 9px; border-radius: 999px; overflow: hidden;
      background: var(--surface-muted); margin: 8px 0 12px;
    }

    .table-wrap { overflow-x: auto; }
    table { width: 100%; border-collapse: collapse; font-size: 12.5px; }
    th, td { padding: 8px 10px; text-align: left; border-bottom: 1px solid var(--border-soft); }
    .table-compact th, .table-compact td { padding: 7px 6px; font-size: 12px; }
    th { color: var(--muted); font-weight: 600; font-size: 11.5px; white-space: nowrap; }
    tbody tr:hover { background: var(--surface-muted); }
    td.num, th.num { text-align: right; font-variant-numeric: tabular-nums; white-space: nowrap; }
    .legend-static { display: inline-flex; align-items: center; gap: 5px; }
    .empty { color: var(--muted); font-size: 13px; padding: 18px 0; text-align: center; }

    .section-head {
      display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between;
      gap: 8px; margin: 26px 0 12px; scroll-margin-top: 108px;
    }
    .section-head h2 {
      margin: 0; font-size: 16.5px; font-weight: 700; letter-spacing: -0.015em;
      display: inline-flex; flex-wrap: wrap; align-items: center; gap: 8px;
    }
    .tag-list { display: flex; flex-wrap: wrap; gap: 4px; }
    .tag {
      display: inline-flex; align-items: center; padding: 1px 7px; border-radius: 999px;
      font-size: 11px; font-weight: 500; background: var(--surface-muted); color: var(--text);
      font-variant-numeric: tabular-nums; white-space: nowrap;
    }
    .sponsor-meta { display: flex; flex-direction: column; gap: 2px; }
    .sponsor-meta code { font-size: 11px; color: var(--muted); }
    details.collapsible-card > summary {
      list-style: none; cursor: pointer; display: flex; flex-wrap: wrap;
      align-items: center; justify-content: space-between; gap: 8px;
      font-size: 14.5px; font-weight: 600; user-select: none;
    }
    details.collapsible-card > summary::-webkit-details-marker { display: none; }
    details.collapsible-card > summary .chev {
      display: inline-block; font-size: 11px; color: var(--muted);
      transition: transform 160ms ease; margin-right: 4px;
    }
    details.collapsible-card[open] > summary .chev { transform: rotate(90deg); }
    details.collapsible-card[open] > summary { margin-bottom: 12px; }

    @media (max-width: 960px) {
      .grid-kpi.cols-3 { grid-template-columns: repeat(2, minmax(0, 1fr)); }
    }
    @media (max-width: 720px) {
      .container { padding: 0 12px 40px; }
      .topbar-wrap { margin: 0 -12px 14px; padding: 10px 12px 8px; }
      .grid-2, .grid-3 { grid-template-columns: 1fr; }
      .grid-kpi, .grid-kpi.cols-3 { grid-template-columns: repeat(2, minmax(0, 1fr)); }
      .kpi-value { font-size: 21px; }
      .kpi-value.compact { font-size: 18px; }
      .funnel-step { grid-template-columns: 110px 1fr 78px; gap: 6px; font-size: 12px; }
    }
    .auth-shell {
      min-height: 100vh; display: flex; align-items: center; justify-content: center; padding: 20px;
    }
    .auth-card { width: 100%; max-width: 400px; }
    .auth-card input {
      width: 100%; padding: 10px 12px; border-radius: 8px;
      border: 1px solid var(--border); background: var(--bg); color: var(--text);
      font-size: 14px; margin: 10px 0 12px;
    }
    .err { color: var(--danger); font-size: 13px; margin-top: 8px; }
    footer {
      margin-top: 28px; padding-top: 14px; border-top: 1px solid var(--border-soft);
      font-size: 12px; color: var(--muted); display: flex; flex-wrap: wrap; justify-content: space-between; gap: 8px;
    }
  </style>
</head>
<body>
  <div id="app"></div>
  <script>
    const BOOT = ${JSON.stringify({ authenticated, configured, relayAdminUrl: safeRelayAdminUrl }).replace(/</g, "\\u003c")};
    const CHANNEL_LABELS = {
      "official-relay": "官方加密中转 (relay.chost.dev)",
      "self-hosted-relay": "自建加密中转",
      "tailscale-serve": "Tailscale HTTPS (Serve)",
      "tailscale-funnel": "Tailscale Funnel",
      "tailscale-ip": "Tailscale IP",
      "lan": "同一 Wi-Fi / 局域网",
      "custom-proxy": "自备隧道 / 反代 (CF/nginx/frp)",
      "remote-peer": "SSH / 远程节点 (Peer)",
    };
    const SURFACE_LABELS = {
      "codex-desktop": "Codex Desktop",
      "web": "CH Web (浏览器)",
      "web-desktop-shell": "CH 独立桌面壳",
      "web-mobile": "手机 / PWA",
      "ssh-remote": "SSH 远端 Host",
      "cli": "CLI / 外部客户端",
    };
    const LANGUAGE_LABELS = {
      "zh": "中文 (zh)",
      "en": "English (en)",
      "ja": "日本語 (ja)",
      "ko": "한국어 (ko)",
      "de": "Deutsch (de)",
      "fr": "Français (fr)",
      "es": "Español (es)",
      "pt": "Português (pt)",
      "ru": "Русский (ru)",
      "other": "其他语言",
    };
    const SPONSOR_SOURCE_LABELS = {
      "zh": "中文 README (zh)",
      "en": "English README (en)",
      "ko": "한국어 README (ko)",
      "web": "官网 / Web (web)",
      "direct": "直接访问 / 未标来源",
      "other": "其他来源",
    };
    const DOWNLOAD_SOURCE_LABELS = {
      "github": "GitHub Releases",
      "cnb": "腾讯 CNB 镜像 (cnb.cool)",
      "r2": "Cloudflare R2 (dl.chost.dev)",
    };
    const DOWNLOAD_CHANNEL_LABELS = {
      "web": "官网 / 302 入口 (web)",
      "app": "程序内更新 (app)",
    };
    const PALETTE = [
      "var(--accent)",
      "var(--green)",
      "var(--purple)",
      "var(--amber)",
      "var(--cyan)",
      "var(--muted)",
    ];
    const SPONSOR_LINE_COLORS = [
      "var(--purple)",
      "var(--amber)",
      "var(--accent)",
      "var(--green)",
    ];

    let state = {
      authenticated: BOOT.authenticated,
      configured: BOOT.configured,
      relayAdminUrl: BOOT.relayAdminUrl || "",
      days: 30,
      data: null,
      loading: false,
      error: "",
      metricMode: "range",
      hiddenSeries: Object.create(null),
    };
    const chartRegistry = new Map();
    let chartSeq = 0;

    const $ = (id) => document.getElementById(id);
    const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;" }[c]));
    const fmt = (n) => Number(n || 0).toLocaleString("en-US");
    const fmtCompact = (n) => {
      const v = Number(n || 0);
      if (v >= 1000000) return (v / 1000000).toFixed(1).replace(/\\.0$/, "") + "M";
      if (v >= 1000) return (v / 1000).toFixed(1).replace(/\\.0$/, "") + "k";
      return String(Math.round(v));
    };
    const pct = (a, b) => b > 0 ? ((a / b) * 100).toFixed(1) + "%" : "—";

    function renderDeltaBadge(current, previous, labelPrefix = "较昨日") {
      const cur = Number(current || 0);
      const prev = Number(previous || 0);
      if (prev <= 0 && cur <= 0) return \`<span class="delta flat">\${labelPrefix} —</span>\`;
      if (prev <= 0) return \`<span class="delta up">\${labelPrefix} +\${fmt(cur)}</span>\`;
      const diff = cur - prev;
      const ratio = (diff / prev) * 100;
      if (Math.abs(ratio) < 0.05) return \`<span class="delta flat">\${labelPrefix} 0%</span>\`;
      const cls = diff > 0 ? "up" : "down";
      const arrow = diff > 0 ? "▲" : "▼";
      const sign = diff > 0 ? "+" : "";
      return \`<span class="delta \${cls}" title="\${labelPrefix} \${fmt(prev)} → \${fmt(cur)} (\${sign}\${fmt(diff)})">\${arrow} \${sign}\${ratio.toFixed(1)}%</span>\`;
    }

    function avgLast(series, key, count = 7, excludeLast = true) {
      if (!series || series.length === 0) return 0;
      const end = excludeLast ? Math.max(0, series.length - 1) : series.length;
      const start = Math.max(0, end - count);
      const slice = series.slice(start, end);
      if (slice.length === 0) return 0;
      return slice.reduce((acc, p) => acc + Number(p[key] || 0), 0) / slice.length;
    }

    function renderSparkline(series, key, color, sliceCount = 14) {
      if (!series || series.length < 2) return "";
      const vals = series
        .slice(-sliceCount)
        .map((p) => p?.[key])
        .filter((v) => v !== null && v !== undefined && Number.isFinite(Number(v)))
        .map((v) => Number(v));
      if (vals.length < 2) return "";
      const max = Math.max(1, ...vals);
      const min = Math.min(0, ...vals);
      const span = Math.max(1, max - min);
      const W = 180, H = 34, padY = 4;
      const coords = vals.map((v, i) => {
        const x = (i / (vals.length - 1)) * W;
        const y = padY + (1 - (v - min) / span) * (H - padY * 2);
        return [x, y];
      });
      const linePts = coords.map(([x, y]) => \`\${x.toFixed(1)},\${y.toFixed(1)}\`).join(" ");
      const areaPts = \`0,\${H} \${linePts} \${W},\${H}\`;
      const last = coords[coords.length - 1];
      const gid = "sp_" + (++chartSeq);
      return \`<div class="spark-wrap"><svg viewBox="0 0 \${W} \${H}" preserveAspectRatio="none">
        <defs><linearGradient id="\${gid}" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stop-color="\${color}" stop-opacity="0.28" />
          <stop offset="100%" stop-color="\${color}" stop-opacity="0.01" />
        </linearGradient></defs>
        <polygon points="\${areaPts}" fill="url(#\${gid})" />
        <polyline fill="none" stroke="\${color}" stroke-width="1.8" stroke-linejoin="round" stroke-linecap="round" points="\${linePts}" />
        <circle cx="\${last[0].toFixed(1)}" cy="\${last[1].toFixed(1)}" r="2.6" fill="\${color}" />
      </svg></div>\`;
    }

    function renderInteractiveChart(chartId, series, lines, opts = {}) {
      if (!series || series.length === 0) return '<div class="empty">暂无趋势数据</div>';
      const hidden = state.hiddenSeries[chartId] || new Set();
      const activeLines = lines.filter((l) => !hidden.has(l.key));
      const W = 580, H = opts.height || 205, padL = 42, padR = 14, padT = 16, padB = 26;
      const plotW = W - padL - padR, plotH = H - padT - padB;
      const isPct = opts.unit === "%";

      let maxVal = isPct ? 10 : 1;
      for (const p of series) {
        for (const l of (activeLines.length ? activeLines : lines)) {
          const raw = p[l.key];
          if (raw !== null && raw !== undefined) {
            maxVal = Math.max(maxVal, Number(raw || 0));
          }
        }
      }
      if (isPct) maxVal = Math.min(100, Math.max(10, Math.ceil(maxVal / 10) * 10));

      const x = (i) => padL + (series.length === 1 ? plotW / 2 : (i / (series.length - 1)) * plotW);
      const y = (v) => padT + plotH - (Math.max(0, v) / maxVal) * plotH;

      const gridLines = [0, 0.5, 1].map((t) => {
        const yy = padT + plotH - t * plotH;
        const val = maxVal * t;
        const txt = isPct ? Math.round(val) + "%" : fmtCompact(val);
        return \`<line x1="\${padL}" y1="\${yy.toFixed(1)}" x2="\${W - padR}" y2="\${yy.toFixed(1)}" stroke="var(--border-soft)" stroke-dasharray="3,3" />
                <text x="\${padL - 7}" y="\${(yy + 3.5).toFixed(1)}" text-anchor="end" font-size="10" fill="var(--muted)">\${txt}</text>\`;
      }).join("");

      const tickIndices = series.length <= 7
        ? series.map((_, i) => i)
        : [0, Math.floor((series.length - 1) * 0.33), Math.floor((series.length - 1) * 0.66), series.length - 1]
            .filter((v, i, arr) => arr.indexOf(v) === i);
      const xLabels = tickIndices.map((idx) => {
        const rawLabel = series[idx].label || (series[idx].day ? series[idx].day.slice(5) : "");
        return \`<text x="\${x(idx).toFixed(1)}" y="\${H - 6}" text-anchor="middle" font-size="10" fill="var(--muted)">\${esc(rawLabel)}</text>\`;
      }).join("");

      const defs = [];
      const paths = activeLines.map((l, li) => {
        const segments = [];
        let cur = [];
        for (let i = 0; i < series.length; i++) {
          const raw = series[i][l.key];
          if (raw === null || raw === undefined) {
            if (cur.length) { segments.push(cur); cur = []; }
          } else {
            cur.push([x(i), y(Number(raw || 0))]);
          }
        }
        if (cur.length) segments.push(cur);
        if (segments.length === 0) return "";

        const gid = \`cg_\${chartId}_\${li}_\${++chartSeq}\`;
        const useArea = li === 0 || opts.fillAll;
        if (useArea) {
          defs.push(\`<linearGradient id="\${gid}" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stop-color="\${l.color}" stop-opacity="0.22" />
            <stop offset="100%" stop-color="\${l.color}" stop-opacity="0.01" />
          </linearGradient>\`);
        }
        const baseY = (padT + plotH).toFixed(1);
        return segments.map((seg) => {
          const lineStr = seg.map(([px, py]) => \`\${px.toFixed(1)},\${py.toFixed(1)}\`).join(" ");
          let area = "";
          if (useArea && seg.length >= 2) {
            const firstX = seg[0][0].toFixed(1);
            const lastX = seg[seg.length - 1][0].toFixed(1);
            area = \`<polygon points="\${firstX},\${baseY} \${lineStr} \${lastX},\${baseY}" fill="url(#\${gid})" />\`;
          }
          const lineEl = seg.length >= 2
            ? \`<polyline fill="none" stroke="\${l.color}" stroke-width="2" stroke-linejoin="round" stroke-linecap="round" points="\${lineStr}" />\`
            : "";
          const dots = series.length <= 31 || seg.length === 1
            ? seg.map(([px, py]) => \`<circle cx="\${px.toFixed(1)}" cy="\${py.toFixed(1)}" r="2.2" fill="\${l.color}" />\`).join("")
            : "";
          return area + lineEl + dots;
        }).join("");
      }).join("");

      const hoverLayer = \`
        <line class="ch-crosshair" x1="0" y1="\${padT}" x2="0" y2="\${padT + plotH}" stroke="var(--muted)" stroke-width="1" stroke-dasharray="3,3" opacity="0" />
        \${activeLines.map((l) => \`<circle class="ch-focus" data-key="\${esc(l.key)}" cx="0" cy="0" r="4.5" fill="\${l.color}" stroke="var(--surface)" stroke-width="2" opacity="0" />\`).join("")}
        <rect class="ch-hit" x="\${padL}" y="\${padT}" width="\${plotW}" height="\${plotH}" fill="transparent" />
      \`;

      chartRegistry.set(chartId, {
        series, lines, activeLines, W, H, padL, padR, padT, padB, plotW, plotH, maxVal, isPct,
      });

      const legend = lines.map((l) => {
        const isMuted = hidden.has(l.key);
        let latestVal = null;
        for (let i = series.length - 1; i >= 0; i--) {
          const raw = series[i]?.[l.key];
          if (raw !== null && raw !== undefined) { latestVal = raw; break; }
        }
        const latestStr = latestVal === null ? "—" : (isPct ? Number(latestVal).toFixed(1) + "%" : fmt(latestVal));
        return \`<span class="legend-item \${isMuted ? "muted" : ""}" data-chart="\${esc(chartId)}" data-key="\${esc(l.key)}" title="点击显示/隐藏该曲线">
          <i class="dot" style="background:\${l.color}"></i>\${esc(l.label)} <strong>\${latestStr}</strong>
        </span>\`;
      }).join("");

      return \`<div class="chart-box" data-chart-id="\${esc(chartId)}">
        <div class="chart-wrap">
          <svg viewBox="0 0 \${W} \${H}">
            <defs>\${defs.join("")}</defs>
            \${gridLines}\${paths}\${xLabels}\${hoverLayer}
          </svg>
        </div>
        <div class="chart-tooltip"></div>
      </div>
      <div class="legend">\${legend}</div>\`;
    }

    function renderColumnChart(chartId, items, color, labelName) {
      if (!items || items.length === 0) return '<div class="empty">暂无周期数据</div>';
      const sliced = items.slice(-12);
      const W = 560, H = 175, padL = 42, padR = 12, padT = 16, padB = 28;
      const plotW = W - padL - padR, plotH = H - padT - padB;
      const maxVal = Math.max(1, ...sliced.map((p) => Number(p.count || 0)));
      const slotW = plotW / sliced.length;
      const barW = Math.min(30, Math.max(8, slotW * 0.56));

      const grid = [0, 0.5, 1].map((t) => {
        const yy = padT + plotH - t * plotH;
        return \`<line x1="\${padL}" y1="\${yy.toFixed(1)}" x2="\${W - padR}" y2="\${yy.toFixed(1)}" stroke="var(--border-soft)" stroke-dasharray="3,3" />
                <text x="\${padL - 7}" y="\${(yy + 3.5).toFixed(1)}" text-anchor="end" font-size="10" fill="var(--muted)">\${fmtCompact(maxVal * t)}</text>\`;
      }).join("");

      const bars = sliced.map((p, i) => {
        const val = Number(p.count || 0);
        const h = Math.max(2, (val / maxVal) * plotH);
        const bx = padL + i * slotW + (slotW - barW) / 2;
        const by = padT + plotH - h;
        const isLast = i === sliced.length - 1;
        const shortLabel = p.period.length > 7 ? p.period.slice(5) : p.period;
        const showLabel = sliced.length <= 6
          || i === sliced.length - 1
          || (i % 2 === 0 && i < sliced.length - 2);
        return \`<g>
          <rect x="\${bx.toFixed(1)}" y="\${by.toFixed(1)}" width="\${barW.toFixed(1)}" height="\${h.toFixed(1)}" rx="4" fill="\${color}" opacity="\${isLast ? "1" : "0.68"}">
            <title>\${esc(p.period)} \${esc(labelName)}: \${fmt(val)}</title>
          </rect>
          \${isLast ? \`<text x="\${(bx + barW / 2).toFixed(1)}" y="\${Math.max(11, by - 4).toFixed(1)}" text-anchor="middle" font-size="10.5" font-weight="700" fill="var(--text)">\${fmtCompact(val)}</text>\` : ""}
          \${showLabel ? \`<text x="\${(bx + barW / 2).toFixed(1)}" y="\${H - 8}" text-anchor="middle" font-size="10" fill="var(--muted)">\${esc(shortLabel)}</text>\` : ""}
        </g>\`;
      }).join("");

      return \`<div class="chart-wrap"><svg viewBox="0 0 \${W} \${H}">\${grid}\${bars}</svg></div>\`;
    }

    function renderDonut(items, labels = {}, centerLabel = "总计", emptyText = "暂无数据") {
      if (!items || items.length === 0) return \`<div class="empty">\${esc(emptyText)}</div>\`;
      const top = items.slice(0, 5);
      const restCount = items.slice(5).reduce((a, b) => a + b.count, 0);
      const list = restCount > 0 ? [...top, { dim: "_other", count: restCount }] : top;
      const total = list.reduce((a, b) => a + b.count, 0);
      if (total <= 0) return \`<div class="empty">\${esc(emptyText)}</div>\`;

      const r = 48, cx = 66, cy = 66, C = 2 * Math.PI * r;
      let offset = 0;
      const segs = list.map((item, idx) => {
        const frac = item.count / total;
        const len = Math.max(0, frac * C - 1.5);
        const color = PALETTE[idx % PALETTE.length];
        const seg = \`<circle cx="\${cx}" cy="\${cy}" r="\${r}" fill="none" stroke="\${color}" stroke-width="15"
          stroke-dasharray="\${len.toFixed(2)} \${(C - len).toFixed(2)}"
          stroke-dashoffset="\${(-offset).toFixed(2)}"
          transform="rotate(-90 \${cx} \${cy})">
          <title>\${esc(item.dim === "_other" ? "其他" : (labels[item.dim] || item.dim))}: \${fmt(item.count)} (\${pct(item.count, total)})</title>
        </circle>\`;
        offset += frac * C;
        return seg;
      }).join("");

      const legend = list.map((item, idx) => {
        const color = PALETTE[idx % PALETTE.length];
        const name = item.dim === "_other" ? "其他" : (labels[item.dim] || item.dim);
        return \`<div class="donut-row">
          <span class="donut-row-l"><i class="dot" style="background:\${color}"></i><span title="\${esc(name)}">\${esc(name)}</span></span>
          <span class="donut-row-r"><strong>\${fmt(item.count)}</strong>(\${pct(item.count, total)})</span>
        </div>\`;
      }).join("");

      return \`<div class="donut-layout">
        <svg class="donut-svg" viewBox="0 0 132 132">
          <circle cx="\${cx}" cy="\${cy}" r="\${r}" fill="none" stroke="var(--surface-muted)" stroke-width="15" />
          \${segs}
          <text x="\${cx}" y="\${cy - 2}" text-anchor="middle" font-size="16" font-weight="700" fill="var(--text)">\${fmtCompact(total)}</text>
          <text x="\${cx}" y="\${cy + 14}" text-anchor="middle" font-size="10" fill="var(--muted)">\${esc(centerLabel)}</text>
        </svg>
        <div class="donut-legend">\${legend}</div>
      </div>\`;
    }

    function renderBars(items, labels = {}, colorClass = "", limit = 12, emptyText = "暂无数据（客户端升级接入零 ID 计数后自动展示）") {
      if (!items || items.length === 0) return \`<div class="empty">\${esc(emptyText)}</div>\`;
      const sliced = items.slice(0, limit);
      const max = Math.max(1, ...sliced.map((i) => i.count));
      const sum = sliced.reduce((acc, i) => acc + i.count, 0);
      return '<div class="bar-list">' + sliced.map((item) => {
        const w = Math.max(2, (item.count / max) * 100);
        const label = labels[item.dim] || item.dim;
        return \`<div class="bar-row">
          <div class="bar-head">
            <span class="bar-name" title="\${esc(label)}">\${esc(label)}</span>
            <span class="bar-num">\${fmt(item.count)} (\${pct(item.count, sum)})</span>
          </div>
          <div class="bar-track"><div class="bar-fill \${colorClass}" style="width:\${w.toFixed(1)}%"></div></div>
        </div>\`;
      }).join("") + "</div>";
    }

    function renderTagPills(items, limit = 4) {
      if (!items || items.length === 0) return '<span class="card-sub">—</span>';
      return '<div class="tag-list">' + items.slice(0, limit).map((item) =>
        \`<span class="tag">\${esc(item.dim)} · \${fmt(item.count)}</span>\`
      ).join("") + '</div>';
    }

    function renderRecentDailyTable(series) {
      if (!series || series.length === 0) return '<div class="empty">暂无每日数据</div>';
      const recent = series.slice(-7).reverse();
      return \`<div class="table-wrap"><table class="table-compact">
        <thead><tr>
          <th>日期</th>
          <th class="num">DAU</th>
          <th class="num">日环比</th>
          <th class="num">新增</th>
          <th class="num">远程活跃</th>
          <th class="num">插件下载</th>
          <th class="num">Star 曝光/点击</th>
        </tr></thead>
        <tbody>
          \${recent.map((p) => {
            const idx = series.indexOf(p);
            const prev = idx > 0 ? series[idx - 1] : null;
            const isToday = idx === series.length - 1;
            const diffBadge = prev ? renderDeltaBadge(p.dau, prev.dau, "") : '<span class="delta flat">—</span>';
            return \`<tr>
              <td style="white-space:nowrap" title="\${esc(p.day)} (UTC)"><strong>\${esc(p.day.slice(5))}</strong>\${isToday ? ' <span class="pill ok" style="margin-left:3px;padding:0 5px;font-size:10px">今日</span>' : ""}</td>
              <td class="num"><strong>\${fmt(p.dau)}</strong></td>
              <td class="num">\${diffBadge}</td>
              <td class="num">\${fmt(p.newUsers)}</td>
              <td class="num">\${fmt(p.remoteUsers)} <span style="color:var(--muted)">(\${pct(p.remoteUsers, p.dau)})</span></td>
              <td class="num">\${fmt(p.extensionInstalls)}</td>
              <td class="num">\${fmt(p.starShown)} / <strong style="color:var(--green)">\${fmt(p.starClicked)}</strong></td>
            </tr>\`;
          }).join("")}
        </tbody>
      </table></div>\`;
    }

    function renderStarPromptSection(d) {
      const sp = d?.starPrompt;
      if (!sp) return "";
      const life = sp.lifetime || { shown: 0, clicked: 0, notClicked: 0, starredGh: 0, openedBrowser: 0, dismissed: 0, clickRate: null };
      const range = sp.range || { shown: 0, clicked: 0, notClicked: 0, starredGh: 0, openedBrowser: 0, dismissed: 0, clickRate: null };
      const today = sp.today || { shown: 0, clicked: 0, notClicked: 0, starredGh: 0, openedBrowser: 0, dismissed: 0, clickRate: null };
      const silentIgnored = Math.max(0, life.notClicked - life.dismissed);
      const methodTotal = life.starredGh + life.openedBrowser;
      const ghPct = methodTotal > 0 ? (life.starredGh / methodTotal) * 100 : 0;
      const browserPct = methodTotal > 0 ? (life.openedBrowser / methodTotal) * 100 : 0;
      const funnelBase = Math.max(life.shown, life.clicked, 1);
      const funnelRows = [
        { label: "累计看到卡片", count: life.shown, color: "var(--accent)" },
        { label: "点击 Star（总计）", count: life.clicked, color: "var(--green)" },
        { label: "├ gh CLI 原地一键", count: life.starredGh, color: "var(--green)" },
        { label: "└ 跳转 GitHub 浏览器", count: life.openedBrowser, color: "var(--purple)" },
        { label: "看到但未点击", count: life.notClicked, color: "var(--amber)" },
        { label: "├ 主动点击关闭 (×)", count: life.dismissed, color: "var(--muted)" },
        { label: "└ 挂起暂未操作", count: silentIgnored, color: "var(--amber)" },
      ];
      const funnelHtml = life.shown === 0 && life.clicked === 0
        ? '<div class="empty">暂无 Star 引导统计数据</div>'
        : \`<div class="funnel-stage">\${funnelRows.map((row) => {
            const w = Math.min(100, (row.count / funnelBase) * 100);
            const rate = life.shown > 0 ? pct(row.count, life.shown) : "—";
            return \`<div class="funnel-step">
              <span class="funnel-step-name" title="\${esc(row.label)}">\${esc(row.label)}</span>
              <div class="funnel-track">
                <div class="funnel-fill" style="width:\${w.toFixed(1)}%;background:\${row.color}">\${w >= 18 ? rate : ""}</div>
              </div>
              <span class="funnel-val"><strong>\${fmt(row.count)}</strong> (\${rate})</span>
            </div>\`;
          }).join("")}</div>\`;

      return \`
        <section id="sec-star">
          <div class="section-head">
            <h2>GitHub Star 引导漏斗</h2>
            <span class="pill">侧边栏卡片 · 本地终身去重 · 零 ID</span>
          </div>
          <div class="grid-kpi">
            <div class="card kpi-card">
              <div class="kpi-top">
                <span class="kpi-label">累计看到卡片人数</span>
                \${today.shown > 0 ? \`<span class="delta up">今日 +\${fmt(today.shown)}</span>\` : '<span class="delta flat">今日 +0</span>'}
              </div>
              <div class="kpi-value">\${fmt(life.shown)}</div>
              <div class="kpi-sub">近 \${d.days} 天新增 +\${fmt(range.shown)}</div>
            </div>
            <div class="card kpi-card">
              <div class="kpi-top">
                <span class="kpi-label">累计点击 Star 人数</span>
                \${today.clicked > 0 ? \`<span class="delta up">今日 +\${fmt(today.clicked)}</span>\` : '<span class="delta flat">今日 +0</span>'}
              </div>
              <div class="kpi-value" style="color:var(--green)">\${fmt(life.clicked)}</div>
              <div class="kpi-sub">整体转化率 <strong>\${pct(life.clicked, life.shown)}</strong> · 近 \${d.days} 天 +\${fmt(range.clicked)}</div>
            </div>
            <div class="card kpi-card">
              <div class="kpi-top">
                <span class="kpi-label">看到但未点击人数</span>
                <span class="delta flat">\${pct(life.notClicked, life.shown)}</span>
              </div>
              <div class="kpi-value">\${fmt(life.notClicked)}</div>
              <div class="kpi-sub">主动关闭 \${fmt(life.dismissed)} · 未点未关 \${fmt(silentIgnored)}</div>
            </div>
            <div class="card kpi-card">
              <div class="kpi-top">
                <span class="kpi-label">点击方式：gh / 浏览器</span>
                <span class="delta flat">gh \${pct(life.starredGh, methodTotal)}</span>
              </div>
              <div class="kpi-value compact">\${fmt(life.starredGh)}<span class="kpi-sep">/</span>\${fmt(life.openedBrowser)}</div>
              <div class="kpi-sub">gh 原地一键 vs 跳转浏览器</div>
            </div>
          </div>
          <div class="grid-2">
            <div class="card">
              <div class="card-title">Star 卡片每日曝光与点击趋势 <span class="card-sub">悬停查看明细 · 近 \${d.days} 天 (UTC)</span></div>
              \${renderInteractiveChart("star-trend", d.series, [
                { key: "starShown", label: "首次看到卡片", color: "var(--accent)" },
                { key: "starClicked", label: "点击 Star", color: "var(--green)" },
                { key: "starDismissed", label: "首次点击关闭", color: "var(--amber)" },
              ])}
            </div>
            <div class="card">
              <div class="card-title">累计转化漏斗 <span class="card-sub">以「累计看到卡片」为 100% 基准</span></div>
              \${methodTotal > 0 ? \`
                <div class="split-bar" title="点击方式占比：gh 原地一键 vs 浏览器跳转">
                  <div style="width:\${ghPct.toFixed(1)}%;background:var(--green)"></div>
                  <div style="width:\${browserPct.toFixed(1)}%;background:var(--purple)"></div>
                </div>
                <div class="legend" style="margin-top:-4px;margin-bottom:12px">
                  <span class="legend-static"><i class="dot" style="background:var(--green)"></i>gh 一键 \${pct(life.starredGh, methodTotal)}</span>
                  <span class="legend-static"><i class="dot" style="background:var(--purple)"></i>浏览器跳转 \${pct(life.openedBrowser, methodTotal)}</span>
                </div>\` : ""}
              \${funnelHtml}
            </div>
          </div>
        </section>\`;
    }

    function renderSponsorSection(d, mode) {
      const sp = d?.sponsors;
      if (!sp) return "";
      const ss = sp.summary || {
        totalClicks: 0, totalUniqueClicks: 0, rangeClicks: 0,
        rangeUniqueClicks: 0, todayClicks: 0, todayUniqueClicks: 0,
      };
      const items = Array.isArray(sp.items) ? sp.items : [];
      const series = Array.isArray(sp.series) ? sp.series : [];
      const pick = (b) => (b ? b[mode] : []);
      const modeLabel = mode === "today" ? "今日" : "近" + d.days + "天累计";
      const topSponsor = items.find((i) => i.rangeClicks > 0) || items[0] || null;

      const slugLines = items.slice(0, 4).map((item, idx) => ({
        key: "s_" + item.slug,
        label: item.name,
        color: SPONSOR_LINE_COLORS[idx % SPONSOR_LINE_COLORS.length],
      }));
      const slugSeries = series.map((p) => {
        const row = { day: p.day };
        for (const item of items.slice(0, 4)) {
          row["s_" + item.slug] = Number(p.bySlug?.[item.slug]?.clicks ?? 0);
        }
        return row;
      });
      const yestSponsor = series.length >= 2 ? series[series.length - 2] : null;

      return \`
        <section id="sec-sponsors">
          <div class="section-head">
            <h2>Sponsor Clicks / 赞助商点击</h2>
            <span class="pill">README &amp; 官网 /go/:slug · 302 实时计数 · 不存原 IP</span>
          </div>

          <div class="grid-kpi">
            <div class="card kpi-card">
              <div class="kpi-top"><span class="kpi-label">累计总点击 (PV)</span></div>
              <div class="kpi-value">\${fmt(ss.totalClicks)}</div>
              <div class="kpi-sub">累计日去重 UV \${fmt(ss.totalUniqueClicks)}</div>
            </div>
            <div class="card kpi-card">
              <div class="kpi-top"><span class="kpi-label">近 \${d.days} 天点击 (PV)</span></div>
              <div class="kpi-value">\${fmt(ss.rangeClicks)}</div>
              <div class="kpi-sub">周期日去重 UV \${fmt(ss.rangeUniqueClicks)}</div>
            </div>
            <div class="card kpi-card">
              <div class="kpi-top">
                <span class="kpi-label">今日点击 (PV)</span>
                \${yestSponsor ? renderDeltaBadge(ss.todayClicks, yestSponsor.clicks) : ""}
              </div>
              <div class="kpi-value">\${fmt(ss.todayClicks)}</div>
              <div class="kpi-sub">今日去重 UV \${fmt(ss.todayUniqueClicks)}</div>
            </div>
            <div class="card kpi-card">
              <div class="kpi-top"><span class="kpi-label">近 \${d.days} 天热门赞助商</span></div>
              <div class="kpi-value" style="font-size:20px;line-height:1.4">\${topSponsor ? esc(topSponsor.name) : "—"}</div>
              <div class="kpi-sub">\${topSponsor && ss.rangeClicks > 0 ? fmt(topSponsor.rangeClicks) + " 次 · 占比 " + pct(topSponsor.rangeClicks, ss.rangeClicks) : items.length + " 个白名单跳转位"}</div>
            </div>
          </div>

          <div class="grid-2">
            <div class="card">
              <div class="card-title">赞助商总点击趋势 <span class="card-sub">近 \${d.days} 天 (UTC) · PV vs 去重 UV</span></div>
              \${renderInteractiveChart("sponsor-total", series, [
                { key: "clicks", label: "总点击 (PV)", color: "var(--accent)" },
                { key: "uniqueClicks", label: "按日去重 (UV)", color: "var(--green)" },
              ])}
            </div>
            <div class="card">
              <div class="card-title">各赞助商按天点击对比 <span class="card-sub">近 \${d.days} 天 (UTC) · PV</span></div>
              \${slugLines.length > 0 ? renderInteractiveChart("sponsor-by-slug", slugSeries, slugLines) : '<div class="empty">暂无赞助商配置</div>'}
            </div>
          </div>

          <div class="card" style="margin-bottom:14px">
            <div class="card-title">赞助商点击明细 <span class="card-sub">总 PV / 周期 PV / 去重 UV · 来源与地区 (\${modeLabel})</span></div>
            <div class="table-wrap"><table>
              <thead><tr>
                <th>赞助商</th>
                <th class="num">总 PV</th>
                <th class="num">总 UV</th>
                <th class="num">近\${d.days}天 PV</th>
                <th class="num">近\${d.days}天 UV</th>
                <th class="num">今日 PV / UV</th>
                <th>README 语言来源 (\${modeLabel})</th>
                <th>地区 Top (\${modeLabel})</th>
              </tr></thead>
              <tbody>
                \${items.length === 0
                  ? '<tr><td colspan="8" class="empty">暂无赞助商数据</td></tr>'
                  : items.map((item) => \`<tr>
                    <td>
                      <div class="sponsor-meta">
                        <strong>\${esc(item.name)}</strong>
                        <code>\${esc(item.goPath)}</code>
                      </div>
                    </td>
                    <td class="num"><strong>\${fmt(item.totalClicks)}</strong></td>
                    <td class="num">\${fmt(item.totalUniqueClicks)}</td>
                    <td class="num"><strong>\${fmt(item.rangeClicks)}</strong></td>
                    <td class="num">\${fmt(item.rangeUniqueClicks)}</td>
                    <td class="num">\${fmt(item.todayClicks)} / \${fmt(item.todayUniqueClicks)}</td>
                    <td>\${renderTagPills(pick(item.sources), 4)}</td>
                    <td>\${renderTagPills(pick(item.countries), 3)}</td>
                  </tr>\`).join("")}
              </tbody>
            </table></div>
          </div>

          <div class="grid-2">
            <div class="card">
              <div class="card-title">README 语言来源分布 <span class="card-sub">\${modeLabel} · en / zh / ko / web</span></div>
              \${renderBars(pick(sp.breakdowns?.sources), SPONSOR_SOURCE_LABELS, "purple", 10, "暂无赞助商点击来源数据")}
            </div>
            <div class="card">
              <div class="card-title">赞助商点击地区分布 <span class="card-sub">\${modeLabel} · CF 边缘国家码，不存 IP</span></div>
              \${renderBars(pick(sp.breakdowns?.countries), {}, "green", 12, "暂无赞助商点击地区数据")}
            </div>
          </div>
        </section>\`;
    }

    function renderDownloadsSection(d, mode) {
      const dl = d?.downloads;
      if (!dl) return "";
      const ds = dl.summary || {
        totalDownloads: 0, rangeDownloads: 0, todayDownloads: 0,
        githubTotal: 0, cnbTotal: 0, r2Total: 0, webTotal: 0, appTotal: 0,
        githubRange: 0, cnbRange: 0, r2Range: 0, webRange: 0, appRange: 0,
      };
      const series = Array.isArray(dl.series) ? dl.series : [];
      const pick = (b) => (b ? b[mode] : []);
      const modeLabel = mode === "today" ? "今日" : "近" + d.days + "天累计";
      const yestDl = series.length >= 2 ? series[series.length - 2] : null;
      const mirrorTotal = Number(ds.cnbTotal || 0) + Number(ds.r2Total || 0);
      const mirrorShare = pct(mirrorTotal, ds.totalDownloads);
      const webShare = pct(ds.webTotal, ds.totalDownloads);

      return \`
        <section id="sec-downloads">
          <div class="section-head">
            <h2>Release Downloads / 安装包下载</h2>
            <span class="pill">官网 /dl/:tag/:asset + 程序内 /v1/downloads/ping · 零设备 ID · 不存 IP</span>
          </div>

          <div class="grid-kpi">
            <div class="card kpi-card">
              <div class="kpi-top"><span class="kpi-label">累计总下载量</span></div>
              <div class="kpi-value">\${fmt(ds.totalDownloads)}</div>
              <div class="kpi-sub">官网 \${fmt(ds.webTotal)} (\${webShare}) · 程序内 \${fmt(ds.appTotal)}</div>
            </div>
            <div class="card kpi-card">
              <div class="kpi-top"><span class="kpi-label">近 \${d.days} 天下载</span></div>
              <div class="kpi-value">\${fmt(ds.rangeDownloads)}</div>
              <div class="kpi-sub">GitHub \${fmt(ds.githubRange)} · R2 \${fmt(ds.r2Range)} · CNB \${fmt(ds.cnbRange)}</div>
            </div>
            <div class="card kpi-card">
              <div class="kpi-top">
                <span class="kpi-label">今日下载</span>
                \${yestDl ? renderDeltaBadge(ds.todayDownloads, yestDl.total) : ""}
              </div>
              <div class="kpi-value">\${fmt(ds.todayDownloads)}</div>
              <div class="kpi-sub">昨日 \${fmt(yestDl?.total)} · UTC 实时聚合</div>
            </div>
            <div class="card kpi-card">
              <div class="kpi-top"><span class="kpi-label">镜像分流占比 (CNB + R2)</span></div>
              <div class="kpi-value" style="color:var(--green)">\${mirrorShare}</div>
              <div class="kpi-sub">CNB \${fmt(ds.cnbTotal)} · R2 \${fmt(ds.r2Total)} · GitHub \${fmt(ds.githubTotal)}</div>
            </div>
          </div>

          <div class="grid-2">
            <div class="card">
              <div class="card-title">下载来源趋势 <span class="card-sub">近 \${d.days} 天 (UTC) · GitHub vs R2 vs CNB</span></div>
              \${renderInteractiveChart("dl-by-source", series, [
                { key: "total", label: "总下载", color: "var(--accent)" },
                { key: "github", label: "GitHub", color: "var(--purple)" },
                { key: "r2", label: "R2 镜像", color: "var(--cyan)" },
                { key: "cnb", label: "CNB 镜像", color: "var(--green)" },
              ])}
            </div>
            <div class="card">
              <div class="card-title">下载渠道趋势 <span class="card-sub">近 \${d.days} 天 (UTC) · 官网 302 vs 程序内更新</span></div>
              \${renderInteractiveChart("dl-by-channel", series, [
                { key: "web", label: "官网 (web)", color: "var(--cyan)" },
                { key: "app", label: "程序内 (app)", color: "var(--amber)" },
              ])}
            </div>
          </div>

          <div class="grid-2">
            <div class="card">
              <div class="card-title">下载版本分布 <span class="card-sub">\${modeLabel}</span></div>
              \${renderBars(pick(dl.breakdowns?.versions), {}, "", 12, "暂无安装包下载数据")}
            </div>
            <div class="card">
              <div class="card-title">下载平台分布 <span class="card-sub">\${modeLabel}</span></div>
              \${renderBars(pick(dl.breakdowns?.platforms), {}, "purple", 12, "暂无安装包平台数据")}
            </div>
          </div>

          <div class="grid-3">
            <div class="card">
              <div class="card-title">来源分布 <span class="card-sub">\${modeLabel}</span></div>
              \${renderDonut(pick(dl.breakdowns?.sources), DOWNLOAD_SOURCE_LABELS, "下载次数", "暂无来源数据")}
            </div>
            <div class="card">
              <div class="card-title">入口渠道 <span class="card-sub">\${modeLabel}</span></div>
              \${renderDonut(pick(dl.breakdowns?.channels), DOWNLOAD_CHANNEL_LABELS, "下载次数", "暂无渠道数据")}
            </div>
            <div class="card">
              <div class="card-title">下载地区分布 <span class="card-sub">\${modeLabel} · CF 边缘国家码，不存 IP</span></div>
              \${renderBars(pick(dl.breakdowns?.countries), {}, "green", 10, "暂无地区数据")}
            </div>
          </div>
        </section>\`;
    }

    function bindChartInteractions() {
      document.querySelectorAll(".chart-box[data-chart-id]").forEach((box) => {
        const id = box.dataset.chartId;
        const cfg = chartRegistry.get(id);
        if (!cfg || cfg.series.length === 0) return;
        const svg = box.querySelector("svg");
        const hit = box.querySelector(".ch-hit");
        const crosshair = box.querySelector(".ch-crosshair");
        const tooltip = box.querySelector(".chart-tooltip");
        const focusDots = [...box.querySelectorAll(".ch-focus")];
        if (!svg || !hit || !crosshair || !tooltip) return;

        const showAt = (clientX) => {
          const rect = svg.getBoundingClientRect();
          if (!rect.width) return;
          const svgX = ((clientX - rect.left) / rect.width) * cfg.W;
          const ratio = Math.max(0, Math.min(1, (svgX - cfg.padL) / Math.max(1, cfg.plotW)));
          const idx = cfg.series.length === 1 ? 0 : Math.round(ratio * (cfg.series.length - 1));
          const point = cfg.series[idx];
          const prev = idx > 0 ? cfg.series[idx - 1] : null;
          const px = cfg.padL + (cfg.series.length === 1 ? cfg.plotW / 2 : (idx / (cfg.series.length - 1)) * cfg.plotW);

          crosshair.setAttribute("x1", px.toFixed(1));
          crosshair.setAttribute("x2", px.toFixed(1));
          crosshair.setAttribute("opacity", "0.8");

          for (const dot of focusDots) {
            const key = dot.dataset.key;
            const raw = point[key];
            if (raw === null || raw === undefined) {
              dot.setAttribute("opacity", "0");
              continue;
            }
            const val = Number(raw || 0);
            const py = cfg.padT + cfg.plotH - (Math.max(0, val) / cfg.maxVal) * cfg.plotH;
            dot.setAttribute("cx", px.toFixed(1));
            dot.setAttribute("cy", py.toFixed(1));
            dot.setAttribute("opacity", "1");
          }

          const rows = cfg.activeLines.map((l) => {
            const raw = point[l.key];
            if (raw === null || raw === undefined) {
              return \`<div class="tt-row">
                <span class="tt-name"><i class="dot" style="background:\${l.color}"></i>\${esc(l.label)}</span>
                <span class="tt-val" style="opacity:0.6">未成熟</span>
              </div>\`;
            }
            const v = Number(raw || 0);
            const prevRaw = prev ? prev[l.key] : null;
            const pv = prevRaw !== null && prevRaw !== undefined ? Number(prevRaw) : null;
            let diffHtml = "";
            if (pv !== null && pv > 0) {
              const delta = v - pv;
              if (delta !== 0) {
                const pDiff = ((delta / pv) * 100).toFixed(0);
                diffHtml = \`<span class="tt-diff \${delta > 0 ? "up" : "down"}">\${delta > 0 ? "+" : ""}\${pDiff}%</span>\`;
              }
            }
            const formatted = cfg.isPct ? v.toFixed(1) + "%" : fmt(v);
            return \`<div class="tt-row">
              <span class="tt-name"><i class="dot" style="background:\${l.color}"></i>\${esc(l.label)}</span>
              <span class="tt-val">\${formatted}\${diffHtml}</span>
            </div>\`;
          }).join("");

          tooltip.innerHTML = \`<div class="tt-day">\${esc(point.day || point.label || "")}</div>\${rows}\`;
          tooltip.classList.add("show");

          const boxRect = box.getBoundingClientRect();
          const relX = ((px / cfg.W) * rect.width);
          const ttW = tooltip.offsetWidth || 168;
          const placeLeft = relX + 14 + ttW > boxRect.width ? Math.max(6, relX - ttW - 14) : relX + 14;
          tooltip.style.left = placeLeft + "px";
        };

        const hide = () => {
          crosshair.setAttribute("opacity", "0");
          for (const dot of focusDots) dot.setAttribute("opacity", "0");
          tooltip.classList.remove("show");
        };

        hit.addEventListener("pointermove", (e) => showAt(e.clientX));
        hit.addEventListener("pointerdown", (e) => showAt(e.clientX));
        hit.addEventListener("pointerleave", hide);
      });

      document.querySelectorAll(".legend-item[data-chart]").forEach((el) => {
        el.addEventListener("click", () => {
          const cid = el.dataset.chart;
          const key = el.dataset.key;
          const set = state.hiddenSeries[cid] || (state.hiddenSeries[cid] = new Set());
          if (set.has(key)) set.delete(key);
          else set.add(key);
          renderDashboard();
        });
      });
    }

    function renderLogin() {
      $("app").innerHTML = \`
        <div class="auth-shell">
          <div class="card auth-card">
            <div class="brand" style="margin-bottom:8px;">
              <h1>CodexHost Analytics</h1>
              <span class="pill">D1 · Zero-ID</span>
            </div>
            \${!state.configured
              ? '<p class="err">服务端尚未配置 <code>DASHBOARD_TOKEN</code> Secret，请先通过 wrangler secret put DASHBOARD_TOKEN 配置。</p>'
              : \`<p class="kpi-sub">请输入管理员 Dashboard Token 以查看零 ID 产品统计与插件生态数据。</p>
                 <form id="login-form">
                   <input id="token-input" type="password" autocomplete="current-password" placeholder="DASHBOARD_TOKEN" required />
                   <button class="btn primary" style="width:100%" type="submit">进入看板</button>
                 </form>
                 \${state.error ? '<div class="err">' + esc(state.error) + '</div>' : ''}\`
            }
            <div style="margin-top:12px;display:flex;justify-content:center;gap:14px;font-size:12.5px;">
              <a href="https://account.chost.dev/admin" rel="noopener" style="color:var(--muted);text-decoration:none;">← 返回用户管理</a>
              <a href="https://account.chost.dev/admin#artifacts" rel="noopener" style="color:var(--muted);text-decoration:none;">产物分享</a>
            </div>
          </div>
        </div>\`;
      const form = $("login-form");
      if (form) {
        form.addEventListener("submit", async (e) => {
          e.preventDefault();
          const token = $("token-input").value.trim();
          state.error = "";
          const res = await fetch("/v1/dashboard/auth", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ token }),
          });
          const data = await res.json().catch(() => ({}));
          if (!res.ok) {
            state.error = "Token 无效，请重试";
            render();
            return;
          }
          state.authenticated = true;
          state.relayAdminUrl = typeof data.relayAdminUrl === "string" ? data.relayAdminUrl : "";
          await loadData();
        });
      }
    }

    function renderDashboard() {
      chartRegistry.clear();
      const d = state.data;
      const s = d?.summary;
      const mode = state.metricMode;
      const pick = (b) => (b ? b[mode] : []);
      const series = d?.series || [];
      const todayPt = series.length >= 1 ? series[series.length - 1] : null;
      const yestPt = series.length >= 2 ? series[series.length - 2] : null;
      const avg7Dau = avgLast(series, "dau", 7, true);
      const avg7New = avgLast(series, "newUsers", 7, true);

      // Daily retention rate trend for matured cohorts only (D1 requires >=1d age, D7 requires >=7d age)
      const todayUtcMs = d?.today ? Date.parse(d.today + "T00:00:00Z") : Date.now();
      const retentionSeries = series
        .filter((p) => p.newUsers > 0)
        .map((p) => {
          const dayMs = Date.parse(p.day + "T00:00:00Z");
          const ageDays = Number.isFinite(dayMs) && Number.isFinite(todayUtcMs)
            ? Math.round((todayUtcMs - dayMs) / 86400000)
            : 0;
          return {
            day: p.day,
            d1Pct: ageDays >= 1 ? Number(((p.retD1 / p.newUsers) * 100).toFixed(1)) : null,
            d7Pct: ageDays >= 7 ? Number(((p.retD7 / p.newUsers) * 100).toFixed(1)) : null,
          };
        })
        .filter((p) => p.d1Pct !== null || p.d7Pct !== null);

      const raUsers = pick(d?.breakdowns?.remoteAccess);
      const findCount = (list, dim) => (list.find((x) => x.dim === dim)?.count ?? 0);
      const officialUsers = findCount(raUsers, "official-relay");
      const selfUsers = findCount(raUsers, "self-hosted-relay");
      const relayTotalUsers = officialUsers + selfUsers;
      const officialPct = relayTotalUsers > 0 ? (officialUsers / relayTotalUsers) * 100 : 50;

      const syncOk = d?.sync?.ok === true;
      const syncText = d?.sync
        ? (syncOk ? \`同步正常 · \${d.sync.sourceCount} 扩展\` : \`同步异常 · \${d.sync.error || "unknown"}\`)
        : "同步状态未知";
      const stickiness = s && s.mau > 0 ? ((s.dauToday / s.mau) * 100).toFixed(1) + "%" : "—";

      $("app").innerHTML = \`
        <div class="container">
          <div class="topbar-wrap">
            <header>
              <div class="brand">
                <i class="live-dot" title="实时 D1 统计"></i>
                <h1>CodexHost 产品数据看板</h1>
                <nav class="console-switch" aria-label="后台切换">
                  <a href="https://account.chost.dev/admin" rel="noopener"><i class="sw-ico" aria-hidden="true">👥</i>用户管理</a>
                  <a href="https://account.chost.dev/admin#artifacts" rel="noopener"><i class="sw-ico" aria-hidden="true">📦</i>产物分享</a>
                  <span class="active" aria-current="page"><i class="sw-ico" aria-hidden="true">📊</i>数据分析</span>
                  \${state.relayAdminUrl ? '<a href="' + esc(state.relayAdminUrl) + '" target="_blank" rel="noopener noreferrer"><i class="sw-ico" aria-hidden="true">🛰️</i>中转管理</a>' : ""}
                </nav>
                <span class="pill">Cloudflare D1 · Zero-ID</span>
                <span class="pill \${syncOk ? "ok" : "warn"}">\${esc(syncText)}</span>
              </div>
              <div class="controls">
                <div class="seg" id="range-seg">
                  \${[7, 14, 30, 90].map((n) => \`<button data-days="\${n}" class="\${state.days === n ? "active" : ""}">\${n}天</button>\`).join("")}
                </div>
                <div class="seg" id="mode-seg">
                  <button data-mode="today" class="\${mode === "today" ? "active" : ""}">今日</button>
                  <button data-mode="range" class="\${mode === "range" ? "active" : ""}">近\${state.days}天累计</button>
                </div>
                <button class="btn" id="refresh-btn">\${state.loading ? "刷新中..." : "刷新"}</button>
                <button class="btn" id="theme-btn">深/浅色</button>
                <button class="btn" id="logout-btn">退出</button>
              </div>
            </header>
            \${d ? \`
              <div class="nav-strip">
                <nav class="nav-links">
                  <a href="#sec-overview">核心总览</a>
                  <a href="#sec-growth">周/月活与留存</a>
                  <a href="#sec-remote">远程访问</a>
                  <a href="#sec-distro">生态与分布</a>
                  <a href="#sec-downloads">安装包下载</a>
                  <a href="#sec-star">Star 漏斗</a>
                  <a href="#sec-sponsors">赞助商</a>
                </nav>
                <span class="stamp">今日 (UTC)：\${esc(d.today)} · 更新于 \${esc((d.generatedAt || "").slice(11, 19))} UTC</span>
              </div>
            \` : ""}
          </div>

          \${state.error ? '<div class="card err" style="margin-bottom:16px">' + esc(state.error) + '</div>' : ''}

          \${!d ? '<div class="card empty">正在加载 D1 统计数据...</div>' : \`
            <section id="sec-overview" class="grid-kpi cols-3" style="scroll-margin-top:108px">
              <div class="card kpi-card">
                <div class="kpi-top">
                  <span class="kpi-label">今日 DAU</span>
                  \${yestPt ? renderDeltaBadge(s.dauToday, yestPt.dau) : ""}
                </div>
                <div class="kpi-value">\${fmt(s.dauToday)}</div>
                <div class="kpi-sub">昨日 \${fmt(yestPt?.dau)} · 近7日均 \${fmt(Math.round(avg7Dau))}</div>
                \${renderSparkline(series, "dau", "var(--accent)")}
              </div>

              <div class="card kpi-card">
                <div class="kpi-top">
                  <span class="kpi-label">今日新增装机</span>
                  \${yestPt ? renderDeltaBadge(s.newUsersToday, yestPt.newUsers) : ""}
                </div>
                <div class="kpi-value" style="color:var(--green)">\${fmt(s.newUsersToday)}</div>
                <div class="kpi-sub">累计装机 \${fmt(s.totalInstalls)} · 7日均 \${fmt(Math.round(avg7New))}</div>
                \${renderSparkline(series, "newUsers", "var(--green)")}
              </div>

              <div class="card kpi-card">
                <div class="kpi-top">
                  <span class="kpi-label">今日远程访问</span>
                  \${yestPt ? renderDeltaBadge(s.remoteUsersToday, yestPt.remoteUsers) : ""}
                </div>
                <div class="kpi-value" style="color:var(--purple)">\${fmt(s.remoteUsersToday)}</div>
                <div class="kpi-sub">占今日 DAU \${pct(s.remoteUsersToday, s.dauToday)}</div>
                \${renderSparkline(series, "remoteUsers", "var(--purple)")}
              </div>

              <div class="card kpi-card">
                <div class="kpi-top">
                  <span class="kpi-label">WAU / MAU</span>
                  <span class="delta flat">黏性 \${stickiness}</span>
                </div>
                <div class="kpi-value compact">\${fmt(s.wau)}<span class="kpi-sep">/</span>\${fmt(s.mau)}</div>
                <div class="kpi-sub">本周 / 本月独立活跃（DAU/MAU \${stickiness}）</div>
                \${renderSparkline(d.weeklySeries, "count", "var(--accent)", 12)}
              </div>

              <div class="card kpi-card">
                <div class="kpi-top">
                  <span class="kpi-label">次日 / 7日留存</span>
                  <span class="delta flat">本地日期判重</span>
                </div>
                <div class="kpi-value compact">\${s.retention.d1Rate === null ? "—" : (s.retention.d1Rate * 100).toFixed(1) + "%"}<span class="kpi-sep">/</span>\${s.retention.d7Rate === null ? "—" : (s.retention.d7Rate * 100).toFixed(1) + "%"}</div>
                <div class="kpi-sub">D1 \${fmt(s.retention.d1Returned)}/\${fmt(s.retention.d1Cohort)} · D7 \${fmt(s.retention.d7Returned)}/\${fmt(s.retention.d7Cohort)}</div>
                \${renderSparkline(retentionSeries, "d1Pct", "var(--cyan)", 14)}
              </div>

              <div class="card kpi-card">
                <div class="kpi-top">
                  <span class="kpi-label">累计插件下载量</span>
                  \${todayPt?.extensionInstalls > 0 ? \`<span class="delta up">今日 +\${fmt(todayPt.extensionInstalls)}</span>\` : '<span class="delta flat">今日 +0</span>'}
                </div>
                <div class="kpi-value">\${fmt(s.totalExtensionDownloads)}</div>
                <div class="kpi-sub">\${d.extensions.length} 个扩展 · D1 实时计数</div>
                \${renderSparkline(series, "extensionInstalls", "var(--amber)")}
              </div>
            </section>

            <section class="grid-2">
              <div class="card">
                <div class="card-title">核心活跃与新增趋势 <span class="card-sub">滑过看明细 · 点击图例可开关曲线</span></div>
                \${renderInteractiveChart("core-trend", series, [
                  { key: "dau", label: "DAU", color: "var(--accent)" },
                  { key: "newUsers", label: "新增装机", color: "var(--green)" },
                  { key: "remoteUsers", label: "远程活跃", color: "var(--purple)" },
                  { key: "extensionInstalls", label: "插件下载", color: "var(--amber)" },
                ])}
              </div>
              <div class="card">
                <div class="card-title">近 7 天逐日变化速览 <span class="card-sub">最新状态与日环比一目了然</span></div>
                \${renderRecentDailyTable(series)}
              </div>
            </section>

            <section id="sec-growth">
              <div class="section-head">
                <h2>周期增长与留存趋势</h2>
                <span class="pill neutral">周活 WAU · 月活 MAU · 逐日留存率</span>
              </div>
              <div class="grid-3">
                <div class="card">
                  <div class="card-title">每周活跃趋势 (WAU) <span class="card-sub">近 12 周</span></div>
                  \${renderColumnChart("wau-col", d.weeklySeries, "var(--accent)", "WAU")}
                </div>
                <div class="card">
                  <div class="card-title">每月活跃趋势 (MAU) <span class="card-sub">近 12 月</span></div>
                  \${renderColumnChart("mau-col", d.monthlySeries, "var(--purple)", "MAU")}
                </div>
                <div class="card">
                  <div class="card-title">次日 / 7日留存率变化 <span class="card-sub">按新增队列日 (%)</span></div>
                  \${renderInteractiveChart("retention-trend", retentionSeries, [
                    { key: "d1Pct", label: "次日留存 (D1)", color: "var(--green)" },
                    { key: "d7Pct", label: "7日留存 (D7)", color: "var(--cyan)" },
                  ], { unit: "%", height: 175 })}
                </div>
              </div>
            </section>

            <section id="sec-remote">
              <div class="section-head">
                <h2>远程访问专题</h2>
                <span class="pill neutral">\${mode === "today" ? "今日实时" : "近" + d.days + "天累计"} · 仅统计真实已认证连接</span>
              </div>
              <div class="grid-2">
                <div class="card">
                  <div class="card-title">官方中转 vs 自建中转 <span class="card-sub">\${mode === "today" ? "今日" : "近" + d.days + "天日活累计"}</span></div>
                  <div class="split-box">
                    <div class="split-item">
                      <span class="kpi-label">官方加密中转 (relay.chost.dev)</span>
                      <strong>\${fmt(officialUsers)}</strong>
                    </div>
                    <div class="split-item">
                      <span class="kpi-label">自建加密中转</span>
                      <strong>\${fmt(selfUsers)}</strong>
                    </div>
                  </div>
                  <div class="split-bar" title="官方 vs 自建中转占比">
                    <div style="width:\${officialPct.toFixed(1)}%;background:var(--accent)"></div>
                    <div style="width:\${(100 - officialPct).toFixed(1)}%;background:var(--purple)"></div>
                  </div>
                  \${renderInteractiveChart("remote-trend", series, [
                    { key: "officialRelayUsers", label: "官方中转日活", color: "var(--accent)" },
                    { key: "selfHostedRelayUsers", label: "自建中转日活", color: "var(--purple)" },
                    { key: "remoteUsers", label: "全部远程日活", color: "var(--amber)" },
                  ], { height: 185 })}
                </div>
                <div class="card">
                  <div class="card-title">全类型远程访问通道分布 <span class="card-sub">\${mode === "today" ? "今日" : "近" + d.days + "天"}</span></div>
                  \${renderBars(raUsers, CHANNEL_LABELS, "purple", 12)}
                </div>
              </div>
            </section>

            <section id="sec-distro">
              <div class="section-head">
                <h2>生态、入口与用户分布</h2>
                <span class="pill neutral">\${mode === "today" ? "今日实时" : "近" + d.days + "天累计"}</span>
              </div>
              <div class="grid-3">
                <div class="card">
                  <div class="card-title">入口形态占比 <span class="card-sub">Desktop vs Web vs Mobile</span></div>
                  \${renderDonut(pick(d.breakdowns.surfaces), SURFACE_LABELS, "入口")}
                </div>
                <div class="card">
                  <div class="card-title">系统与架构分布 <span class="card-sub">macOS / Windows / Linux</span></div>
                  \${renderDonut(pick(d.breakdowns.osArch), {}, "设备")}
                </div>
                <div class="card">
                  <div class="card-title">界面语言分布 <span class="card-sub">粗粒度主语言码</span></div>
                  \${renderDonut(pick(d.breakdowns.uiLanguages), LANGUAGE_LABELS, "语言")}
                </div>
              </div>

              <div class="grid-3">
                <div class="card">
                  <div class="card-title">Harness 使用排行 <span class="card-sub">实际发消息活跃</span></div>
                  \${renderBars(pick(d.breakdowns.harnesses), {}, "purple", 20)}
                </div>
                <div class="card">
                  <div class="card-title">国家 / 地区分布 <span class="card-sub">CF 边缘推断，不存 IP</span></div>
                  \${renderBars(pick(d.breakdowns.countries), {}, "green", 12)}
                </div>
                <div class="card">
                  <div class="card-title">版本分布 <span class="card-sub">CodexHost &amp; Codex Desktop</span></div>
                  \${renderBars(pick(d.breakdowns.appVersions), {}, "", 8)}
                  <div style="height:14px"></div>
                  <div class="card-title" style="font-size:13.5px;margin-bottom:8px">Codex Desktop 版本</div>
                  \${renderBars(pick(d.breakdowns.codexVersions), {}, "amber", 8)}
                </div>
              </div>

              <details class="card collapsible-card">
                <summary>
                  <span><i class="chev">▶</i>插件市场生态</span>
                  <span class="card-sub">共 \${d.extensions.length} 个扩展 · 累计 \${fmt(s.totalExtensionDownloads)} 下载 · 点击展开明细</span>
                </summary>
                <div class="table-wrap"><table>
                  <thead><tr>
                    <th>扩展 ID</th>
                    <th class="num">累计下载</th>
                    <th class="num">近\${d.days}天新增</th>
                    <th class="num">更新时间 (UTC)</th>
                  </tr></thead>
                  <tbody>
                    \${d.extensions.map((e) => \`<tr>
                      <td><code>\${esc(e.id)}</code></td>
                      <td class="num"><strong>\${fmt(e.downloads)}</strong></td>
                      <td class="num">\${fmt(e.rangeDownloads)}</td>
                      <td class="num" style="color:var(--muted)">\${esc((e.updatedAt || "").slice(0, 19).replace("T", " "))}</td>
                    </tr>\`).join("")}
                  </tbody>
                </table></div>
              </details>
            </section>

            \${renderDownloadsSection(d, mode)}

            \${renderStarPromptSection(d)}

            \${renderSponsorSection(d, mode)}

            <footer>
              <span>数据生成时间 (UTC)：\${esc(d.generatedAt)}</span>
              <span>去重逻辑全在客户端本地完成；服务端零设备表、零设备 ID、零 IP，仅存聚合计数</span>
            </footer>
          \`}
        </div>\`;

      bindChartInteractions();

      $("range-seg")?.addEventListener("click", (e) => {
        const btn = e.target.closest("button[data-days]");
        if (!btn) return;
        state.days = Number(btn.dataset.days);
        loadData();
      });
      $("mode-seg")?.addEventListener("click", (e) => {
        const btn = e.target.closest("button[data-mode]");
        if (!btn) return;
        state.metricMode = btn.dataset.mode;
        render();
      });
      $("refresh-btn")?.addEventListener("click", () => loadData());
      $("theme-btn")?.addEventListener("click", () => {
        const cur = document.documentElement.dataset.theme;
        const next = cur === "dark" ? "light" : "dark";
        document.documentElement.dataset.theme = next;
        try { localStorage.setItem("ch-dash-theme", next); } catch {}
      });
      $("logout-btn")?.addEventListener("click", async () => {
        await fetch("/v1/dashboard/logout", { method: "POST" });
        state.authenticated = false;
        state.data = null;
        render();
      });
    }

    async function loadData() {
      state.loading = true;
      state.error = "";
      render();
      try {
        const res = await fetch("/v1/dashboard/overview?days=" + state.days);
        if (res.status === 401) {
          state.authenticated = false;
          state.data = null;
          return;
        }
        if (!res.ok) throw new Error("HTTP " + res.status);
        state.data = await res.json();
      } catch (err) {
        state.error = "加载失败：" + (err?.message || err);
      } finally {
        state.loading = false;
        render();
      }
    }

    function render() {
      if (!state.authenticated) renderLogin();
      else renderDashboard();
    }

    try {
      const savedTheme = localStorage.getItem("ch-dash-theme");
      if (savedTheme === "dark" || savedTheme === "light") {
        document.documentElement.dataset.theme = savedTheme;
      }
    } catch {}

    render();
    if (state.authenticated) loadData();
  </script>
</body>
</html>`;
}
