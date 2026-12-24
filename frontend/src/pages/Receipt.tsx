import { useRef } from 'react'
import { api } from '../api'
import { Button, Modal, type Ctx } from '../ui'
import { isWebUsbAvailable, printEscPosBase64 } from '../utils/webUsbPrinter'

export interface ReceiptData { saleId: string; invoiceNumber: string; html: string; escposBase64: string }

export default function Receipt({ ctx, receipt, onClose }: { ctx: Pick<Ctx, 'notify' | 'fail'>; receipt: ReceiptData; onClose: () => void }) {
  const frame = useRef<HTMLIFrameElement>(null)
  return (
    <Modal title="Receipt" onClose={onClose} actions={
      <>
        <Button variant="primary" onClick={() => frame.current?.contentWindow?.print()}>Print / PDF</Button>
        <Button title="Network receipt printer" onClick={() => api.post(`/printers/receipts/${receipt.saleId}`).then((r) => ctx.notify(r.message), ctx.fail)}>Thermal</Button>
        {isWebUsbAvailable() && (
          <Button title="USB receipt printer (Chrome or Edge)"
            onClick={() => printEscPosBase64(receipt.escposBase64).then((r) => (r.success ? ctx.notify(r.message) : ctx.fail(new Error(r.message))), ctx.fail)}>
            USB
          </Button>
        )}
      </>
    }>
      {/* Its own frame: the receipt's styles stay out of the app, and only the receipt is printed */}
      <iframe ref={frame} title={`Receipt ${receipt.invoiceNumber}`} srcDoc={receipt.html} sandbox="allow-same-origin allow-modals" className="w-full h-[60vh] border-0" />
    </Modal>
  )
}
