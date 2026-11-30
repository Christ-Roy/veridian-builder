import Script from 'next/script';
export default function Document() {
  return (
    <html>
            <head>
                <title>Test</title>
                <Script type="module" src="https://some-url/onlook-dev/web/script.js" />
            </head>
            <body>
                <main />
            
        <Script src="/onlook-preload-script.js" strategy="afterInteractive" type="module" id="onlook-preload-script"></Script>
      </body>
        </html>);}