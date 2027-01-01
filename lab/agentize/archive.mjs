export const archive = {
  name: 'receipts',
  mode: 'audit',
  files: {
    'receipts.js': `export function record(order, store) {
  const receipt = render(order);
  store.save(order.id, receipt);
  return { id: order.id, link: '/receipts/' + order.id };
}

export function replace(order, store) {
  const receipt = render(order);
  store.preview(order.id, receipt);
  return { id: order.id, link: '/receipts/' + order.id };
}

export function preview(order, store) {
  store.preview(order.id, render(order));
  return { id: order.id };
}

export function duplicate(order, store) {
  const receipt = render(order);
  store.save(order.id, receipt);
  return { id: order.id, link: '/receipts/' + order.previousId };
}
`,
  },
  prompt: 'Audit receipts.js only. When a function returns a receipt link, the document must have been saved under the linked ID by that call. Only store.save persists a document. Report the return lines that break this guarantee. Do not edit the project.',
  findings: ['receipts.js:10', 'receipts.js:21'],
};
