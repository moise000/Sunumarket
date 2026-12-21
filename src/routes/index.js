import { Router } from '../lib/router.js';
import { HttpError } from '../lib/http.js';
import * as S from './shop.js';
import { registerAdmin } from './admin/index.js';

export const router = new Router();
const wrap = (fn) => async (ctx) => { await fn(ctx); if (!ctx.sent) throw new HttpError(404); };

router.get('/', wrap(S.home));
router.get('/boutique', wrap(S.shop));
router.get('/recherche/suggestions', wrap(S.suggest));
router.get('/categorie/:slug', wrap(S.categoryPage));
router.get('/promotions', wrap(S.promotions));
router.get('/packs', wrap(S.packsPage));
router.get('/produit/:slug', wrap(S.productPage));
router.get('/panier', wrap(S.cartPage));
router.post('/panier/ajouter', wrap(S.cartAdd));
router.post('/panier/modifier', wrap(S.cartUpdate));
router.post('/panier/code', wrap(S.cartCode));
router.get('/commande', wrap(S.checkoutGet));
router.post('/commande', wrap(S.checkoutPost));
router.get('/commande/confirmation/:code', wrap(S.confirmation));
router.post('/commande/confirmation/:code/paiement', wrap(S.paymentRef));
router.get('/suivi', wrap(S.track));
router.get('/suivi/etat', wrap(S.trackState));
router.get('/livraison', wrap(S.delivery));
router.get('/contact', wrap((ctx) => S.contactPage(ctx, { done: ctx.query.envoye === '1' })));
router.post('/contact', wrap(S.contactSubmit));
router.get('/conditions-de-vente', wrap(S.legal('terms', 'Conditions de vente')));
router.get('/mentions-legales', wrap(S.legal('legal_notice', 'Mentions légales')));
router.get('/confidentialite', wrap(S.legal('privacy_policy', 'Politique de confidentialité')));
router.get('/plan-du-site', wrap(S.sitemapPage));
router.get('/sitemap.xml', wrap(S.sitemapXml));
router.get('/robots.txt', wrap(S.robotsTxt));

registerAdmin(router);
