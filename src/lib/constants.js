export const ORDER_STATUS = {
  new: 'Nouvelle',
  confirmed: 'Confirmée',
  preparing: 'En préparation',
  out_for_delivery: 'En livraison',
  delivered: 'Livrée',
  cancelled: 'Annulée',
};
/** Étapes affichées dans le suivi client (hors annulation). */
export const ORDER_STEPS = ['new', 'confirmed', 'preparing', 'out_for_delivery', 'delivered'];
export const ORDER_TONE = { new: 'accent', confirmed: 'info', preparing: 'info', out_for_delivery: 'info', delivered: 'success', cancelled: 'danger' };

export const PAYMENT_METHODS = {
  cod: 'Paiement à la livraison (espèces)',
  wave: 'Wave',
  orange_money: 'Orange Money',
};
export const PAYMENT_STATUS = { pending: 'En attente', paid: 'Payé', refunded: 'Remboursé' };

export const MSG = {
  error: 'Une erreur est survenue. Veuillez réessayer.',
};
