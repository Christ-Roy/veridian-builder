import Script from "next/script";export default function Document() {
  return (
    <html>
            <body>
        <Script src="/onlook-preload-script.js" strategy="afterInteractive" type="module" id="onlook-preload-script"></Script>
      </body>
        </html>);}