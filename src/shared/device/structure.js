import { expand, stateMemo } from '../core/logic.js';
import * as model from '../core/model.js';

export function createStructure(ctx) {
  const text = (n) => model.nodeText(ctx.S.model, ctx.S.values, n);

  const visible = (nodes) => expand(nodes, ctx.S.values, [], stateMemo(ctx.S.model, ctx.S.values));

  const buildPages = (nodes) => model.buildPages(ctx.S.model, ctx.S.values, nodes);

  const buildComTree = (nodes, useFlag) => model.buildComTree(ctx.S.model, ctx.S.values, nodes, useFlag);

  const buildChannels = (nodes = ctx.S.model.dynamic, out = []) => model.buildChannels(ctx.S.model, ctx.S.values, nodes, out);

  const countComs = (nodes) => model.countComs(ctx.S.model, ctx.S.values, nodes);

  return { text, visible, buildPages, buildComTree, buildChannels, countComs };
}
