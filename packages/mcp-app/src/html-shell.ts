/**
 * Wrap a self-contained browser JS bundle into a strict-CSP-compatible
 * single HTML document served as `text/html;profile=mcp-app`.
 */
export function wrapMcpAppHtml(bundleJs: string): string {
  const safeJs = bundleJs.replace(/<\/script>/gi, '<\\/script>');
  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>Breadboard</title>
  <style>
    html, body, #root {
      height: 100%;
      width: 100%;
      margin: 0;
      padding: 0;
      overflow: hidden;
      background: var(--color-background-primary, transparent);
      color: var(--color-text-primary, inherit);
    }
  </style>
</head>
<body>
  <div id="root"></div>
  <script>${safeJs}</script>
</body>
</html>
`;
}
