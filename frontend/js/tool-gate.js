/**
 * Shown on every individual tool page. Checks the same /api/tools list the
 * homepage and the admin dashboard both read, and if this page's own tool
 * is switched off, shows a banner with the admin's reason at the top of the
 * page. This is a heads-up only - the real enforcement is server-side (the
 * tool's own API routes already return a 503 with this same reason, and
 * every page's existing error handling already surfaces that), so a stale
 * cached "enabled" view here for a few seconds never lets a disabled tool
 * actually be used, it would just delay this banner from appearing.
 *
 * Each page sets window.TOOL_SLUG before loading this script, e.g.:
 *   <script>window.TOOL_SLUG = 'converter';</script>
 *   <script src="/static/js/tool-gate.js"></script>
 */
(function () {
    const slug = window.TOOL_SLUG;
    if (!slug) return;

    fetch('/api/tools')
        .then(res => res.json())
        .then(data => {
            const tool = (data.tools || []).find(t => t.slug === slug);
            if (!tool || tool.enabled) return;

            const banner = document.createElement('div');
            banner.setAttribute('role', 'alert');
            banner.style.cssText = [
                'position:sticky', 'top:0', 'z-index:9999', 'width:100%',
                'box-sizing:border-box', 'padding:12px 20px',
                'background:#7c2d3c', 'color:#fff',
                'font-family:system-ui,-apple-system,sans-serif',
                'font-size:14px', 'line-height:1.4', 'text-align:center',
            ].join(';');
            const reason = tool.disabled_reason || 'This tool is temporarily unavailable. Please check back soon.';
            banner.textContent = '\u26a0\ufe0f ' + reason;
            document.body.insertBefore(banner, document.body.firstChild);
        })
        .catch(() => {
            // Best-effort heads-up only; if this fails, the page just
            // loads normally and the server-side gate still applies.
        });
})();
