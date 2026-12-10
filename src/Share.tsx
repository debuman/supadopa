import { siteOrigin } from "./lib/site";
import { useState } from "react";
import { QRCodeSVG } from "qrcode.react";
import { Copy } from "lucide-react";
import { Modal } from "./Modal";
export function Share({ close }: { close: () => void }) {
  const url = new URL("/?board=live", siteOrigin).href;
  const [copied, setCopied] = useState(false);
  return (
    <Modal label="Share the live board" close={close}>
      <h2>Join the live board</h2>
      <p>Scan to add a memory from your phone.</p>
      <div className="qr">
        <QRCodeSVG value={url} size={216} level="M" marginSize={4} />
      </div>
      <div className="share-url">
        <a href={url}>{url}</a>
        <button
          aria-label="Copy board link"
          onClick={async () => {
            try {
              await navigator.clipboard.writeText(url);
              setCopied(true);
            } catch {
              setCopied(false);
            }
          }}
        >
          <Copy size={15} />
          {copied ? "Copied" : "Copy"}
        </button>
      </div>
    </Modal>
  );
}
