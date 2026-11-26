// Playable v2 example. An unconfirmed quote is data, not reserved stock.
import { exactKeys, whole } from '../json.mjs';

const PRICE = 3;
const SHELF = 2;
const PURSE = SHELF * PRICE;
const choice = (id, label, reason = '', intent = 'normal') =>
  ({ id, label, reason, intent, enabled: !reason });
const cancel = () => choice('cancel', 'Cancel this order', '', 'guarded');

function available(s, packs) {
  if (s.stock < packs) return 'Not enough packs remain on the shelf.';
  return '';
}

function counter(s) {
  if (s.packs > 0) return { title: 'Receipt', text: 'Your provisions are packed.', choices: [] };
  if (!s.order) return {
    title: 'Provision counter', text: 'Order rations for the journey.',
    choices: [choice('order', 'Start a provision order')],
  };
  if (s.order.step === 'quantity') return {
    title: 'Choose quantity', text: `Ration packs cost ${PRICE} coins each. Choose a quantity for a quote.`,
    choices: [choice('one', 'One pack', available(s, 1)), choice('two', 'Two packs', available(s, 2)), cancel()],
  };
  const n = s.order.quantity;
  const choices = [choice('pay', `Pay ${n * PRICE} coins`, available(s, n))];
  if (s.stock === SHELF) choices.push(choice('yield', 'Let the next traveller buy one pack first'));
  choices.push(cancel());
  return {
    title: 'Review order', text: `Quote: ${n} pack(s) for ${PRICE * n} coins. Stock is not reserved.`, choices,
  };
}

export default {
  id: 'provision-counter', version: 1,
  initial: () => ({ coins: PURSE, packs: 0, stock: SHELF, order: null }),
  validate(s) {
    if (!exactKeys(s, ['coins', 'packs', 'stock', 'order']) || !whole(s.packs, 0, SHELF) ||
        s.coins !== PURSE - PRICE * s.packs || !whole(s.stock, 0, SHELF)) return false;
    // The counter serves at most one other traveller, for one pack.
    if (!whole(SHELF - s.stock - s.packs, 0, 1)) return false;
    if (s.order === null) return true;
    if (s.packs !== 0) return false;
    if (exactKeys(s.order, ['step'])) return s.order.step === 'quantity';
    // A once-valid quote may now exceed stock; keep it visible and cancellable.
    return !!exactKeys(s.order, ['step', 'quantity']) && s.order.step === 'review' && whole(s.order.quantity, 1, SHELF);
  },
  view(s) {
    return {
      ...counter(s), phase: s.packs > 0 ? 'ended' : 'playing',
      status: `Coins: ${s.coins}; packed: ${s.packs}; shelf: ${s.stock}.`,
      bag: `Ration packs: ${s.packs}`, map: 'Waystation provision counter',
    };
  },
  apply(s, id) {
    const action = counter(s).choices.find(c => c.id === id);
    if (!action?.enabled) return { kind: 'refused', reason: action?.reason || 'Not an option at this counter.' };
    const accepted = outcome => ({ kind: 'accepted', outcome });
    switch (id) {
      case 'order':
        s.order = { step: 'quantity' };
        return accepted('Order opened.');
      case 'one':
      case 'two':
        s.order = { step: 'review', quantity: id === 'one' ? 1 : 2 };
        return accepted('Quote prepared; no payment taken.');
      case 'yield':
        s.stock--;
        return accepted('The other traveller bought one pack.');
      case 'cancel':
        s.order = null;
        return accepted('Order cancelled; no payment taken.');
      case 'pay': {
        const n = s.order.quantity;
        s.coins -= n * PRICE;
        s.stock -= n;
        s.packs += n;
        s.order = null;
        return accepted(`Paid ${n * PRICE} coins and packed ${n} ration pack(s).`);
      }
    }
  },
};
