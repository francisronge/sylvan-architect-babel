import * as d3 from 'd3';
import { getNodeId } from '../../replay/displayIdentity.ts';
import { markerScaleAtZoom } from '../../replay/rendererMetrics.ts';
import { isSyntheticWorkspaceRootNode } from '../../replay/replayCanvas.ts';
import { formatAuthoredWitnessSurface, formatIndexedSurfaceForDisplayValue, isOwnNodeNotation, isTraceLike, isWordlessCategoryLeaf } from '../../replay/replaySurfaceNotation.ts';
import type { HierNode } from '../../replay/types.ts';
import type { SyntaxNode } from '../../types.ts';
import type { DrawingLayer } from './drawingContext.ts';
import { labelBelongsToNode } from './treeMeasurements.ts';

export const alignReplayUnaryTerminalLeaves = (root: d3.HierarchyPointNode<SyntaxNode>, replayVisibleNodeIdSet: Set<string> | null) => {
  root.eachBefore((node) => {
    const children = Array.isArray(node.children) ? node.children : [];
    const layoutChildren = children.filter((child) =>
      !isSyntheticWorkspaceRootNode(child)
    );
    if (layoutChildren.length !== 1) return;
    const child = layoutChildren[0];
    if (
      replayVisibleNodeIdSet
      && (
        !replayVisibleNodeIdSet.has(getNodeId(node))
        || !replayVisibleNodeIdSet.has(getNodeId(child))
      )
    ) return;
    if (!child) return;
    if (isSyntheticWorkspaceRootNode(node) || isSyntheticWorkspaceRootNode(child)) return;
    const childHasChildren = Array.isArray(child.children) && child.children.length > 0;
    const isTerminalLeaf = !childHasChildren && !isWordlessCategoryLeaf(child.data);
    if (isTerminalLeaf) {
      child.x = node.x;
    }
  });
};

export const hasTreeGapNotation = (g: DrawingLayer, nodeId: string, text: string): boolean => Boolean(
  g.selectAll<SVGTextElement, HierNode>('.category-label, .terminal-label')
    .filter(function exactGapOccurrence() {
      return labelBelongsToNode(this, nodeId);
    })
    .filter(function sameGapNotation(node) {
      if (!text) return false;
      if (this.textContent === text || isOwnNodeNotation(node?.data, text)) return true;
      if (this.getAttribute('data-default-label') !== text) return false;
      const index = this.getAttribute('data-trace-index');
      const formatted = isTraceLike(text)
        ? formatAuthoredWitnessSurface(text, index)
        : formatIndexedSurfaceForDisplayValue(text, index);
      return this.textContent === formatted;
    })
    .node()
);

const overlayMarkerScale = (zoom: number) => markerScaleAtZoom(zoom || 1);

/** Deferred markers read the mounted camera when painted, after fitting. */
export function appendOverlayMarker(
  primitiveHost: DrawingLayer,
  markX: number,
  markY: number,
  markerScale?: number,
  badgeGap = 0,
  treeNotation = false,
  stackIndex = 0
) {
  const host = primitiveHost.node();
  const scale = markerScale ?? overlayMarkerScale(host ? d3.zoomTransform(host).k : 1);
  return primitiveHost.append('g')
    .attr('class', treeNotation ? 'vr-tree-notation' : 'vr-overlay-marker')
    .attr('data-vr-x', String(markX - (treeNotation ? stackIndex * badgeGap * scale : 0)))
    .attr('data-vr-y', String(markY))
    .attr('data-vr-stack-offset', treeNotation ? String(stackIndex * badgeGap) : null)
    .attr('transform', `translate(${markX},${markY}) scale(${scale})`);
}

/**
 * Case and agreement lines keep a screen thickness, like overlay markers, until
 * the tree is so small that markers shrink with it. Then the lines do too.
 */
export function scaleDependencyLines(layers: d3.Selection<SVGGElement, unknown, d3.BaseType, unknown>, zoom: number) {
  layers.style('--line-scale', String(overlayMarkerScale(zoom) * (zoom || 1)));
}

export function rescaleOverlayMarkers(g: DrawingLayer, zoom: number) {
  scaleDependencyLines(g.selectAll<SVGGElement, unknown>('.babel-agreement-case-relation-layer'), zoom);
  g.selectAll<SVGGElement, unknown>('.vr-overlay-marker').attr('transform', function () {
    const x = Number(this.dataset.vrX || 0);
    const y = Number(this.dataset.vrY || 0);
    return `translate(${x},${y}) scale(${overlayMarkerScale(zoom)})`;
  });
}
