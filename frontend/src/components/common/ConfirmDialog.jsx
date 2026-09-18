// A confirmation the page owns, instead of window.confirm().
//
// window.confirm blocks the whole tab, cannot be styled, cannot be themed, and
// on mobile browsers renders as an unlabelled system sheet that says nothing
// about which product is asking. It is also untestable. This is the same
// question asked in the product's own dialog - built on the existing Modal, so
// it inherits Escape-to-close, the focus move and the scroll lock.
//
// Destructive by default: the confirming button is the danger variant, because
// every current caller is deleting or declining something.

import { Button, Modal } from '../ui/index.jsx';

export default function ConfirmDialog({
  title,
  description,
  children,
  confirmLabel = 'Confirm',
  cancelLabel = 'Cancel',
  tone = 'danger',
  loading = false,
  onConfirm,
  onCancel,
}) {
  return (
    <Modal
      title={title}
      description={description}
      size="sm"
      // Clicking away or pressing Escape is a "no" - never a silent yes.
      onClose={loading ? () => {} : onCancel}
      footer={
        <>
          <Button variant="secondary" onClick={onCancel} disabled={loading}>
            {cancelLabel}
          </Button>
          <Button variant={tone} loading={loading} onClick={onConfirm}>
            {confirmLabel}
          </Button>
        </>
      }
    >
      {children}
    </Modal>
  );
}
