
import { N_ } from '../../../../shared/core/i18n.js';
import { usedProducts } from '../../../core/product-refs.js';
import { makerOfApp, planTidy } from '../../knxproj/product-tidy.js';
import { StoreError } from './base.js';
import { late } from './ctx.js';
import { outerNames, readOuter } from './outer-files.js';

const OUTER_XML = /^M-[0-9A-Fa-f]{4}\//;

export function createProductRepair(ctx) {
  const { boxOf, productsGuard, productSource, stageProducts, xmlParts, readIndex } = late(ctx, 'boxOf', 'productsGuard', 'productSource', 'stageProducts', 'xmlParts', 'readIndex');

  const appsOf = (entries) => new Set(entries.flatMap((e) => [...(e.apps ?? []).map((a) => makerOfApp(a.id)).filter(Boolean), ...(e.makers ?? [])]));

  function situation(prj) {
    const box = boxOf(prj);
    let u = null;
    const used = () => (u ??= usedProducts(xmlParts(prj).files.installations.map((i) => i.text)));
    return {
      box,
      entry: (e) => ({ pid: e.id, files: () => productSource(prj, e.id), listed: Array.isArray(e.files), makers: e.makers ?? [], items: (e.items ?? []).map((i) => i.id), apps: (e.apps ?? []).map((a) => a.id) }),
      common: {
        outer: { names: outerNames(box).filter((n) => OUTER_XML.test(n)), read: (n) => readOuter(box, n) },
        used: { get h2p() { return used().h2p; }, get products() { return used().products; } },
        log: (m) => console.warn(`Projekt ${prj}: ${m}`),
      },
    };
  }

  function tidyPlanOf(prj, { stay, leaving = [], added = null }) {
    const s = situation(prj);
    const touched = [...leaving, ...(added ? [{ apps: added.apps.map((id) => ({ id })), makers: added.makers }] : [])];
    const makers = touched.every((e) => e.apps?.length) ? appsOf(touched) : null;
    const plan = planTidy({ ...s.common, stay: [...stay.map(s.entry), ...(added ? [added] : [])], leaving: leaving.map(s.entry), makers });
    if (plan.atRisk.length) {
      throw new StoreError(409, N_('Eine Produktdatei des Herstellers {makers} ist gerade nicht lesbar. Sie enthält möglicherweise ein Produkt, das ein Gerät im Projekt nutzt – es wurde nichts geändert. Bitte erneut versuchen.'),
        { code: 'productRescue', makers: plan.atRisk }, { makers: plan.atRisk.join(', ') });
    }
    return { box: s.box, plan };
  }

  function repairProducts(prj, { log = (m) => console.warn(m) } = {}) {
    productsGuard(prj);
    const index = readIndex(prj);
    const s = situation(prj);
    const plan = planTidy({ ...s.common, stay: index.map(s.entry) });
    if (!plan.products.size && !plan.outer.size) return null;
    const done = { products: plan.products.size, outer: plan.outer.size };
    const next = stageProducts(prj, { index, plan: { box: s.box, plan } });
    ctx.historyClearRepaired?.(prj);
    return ctx.historyExit(() => {
      next.save();
      log(`Projekt ${prj}: Produktdaten von ${done.products} Einträgen von Verweisen ins Leere bereinigt (ARB-58).`);
      return done;
    });
  }

  return { repairProducts, tidyPlanOf };
}
