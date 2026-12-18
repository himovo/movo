import type { WikiGraphNode } from '@/api/knowledge-wiki';
import type { GraphPoint } from './wikiGraphLayout';
import { wikiGraphBounds } from './wikiGraphLayout';

export interface GraphLabel {
  id: string;
  kind: WikiGraphNode['kind'];
  text: string;
  x: number;
  y: number;
  width: number;
  height: number;
}

interface Box { x: number; y: number; width: number; height: number }

const HEIGHT = 30;
const GAP = 11;

function displayTitle(value: string): string {
  const title = value.trim();
  return Array.from(title).length > 23 ? `${Array.from(title).slice(0, 22).join('')}…` : title;
}

function textWidth(value: string): number {
  return Math.min(330, Math.max(46, Array.from(value).reduce((width, char) => width + (char.charCodeAt(0) > 255 ? 17 : 9), 0) + 20));
}

function overlap(a: Box, b: Box): number {
  return Math.max(0, Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x))
    * Math.max(0, Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y));
}

export function layoutWikiGraphLabels(nodes: WikiGraphNode[], points: GraphPoint[]): GraphLabel[] {
  const nodeById = new Map(nodes.map(node => [node.id, node]));
  const placed: Box[] = [];
  const labels: GraphLabel[] = [];
  const ordered = [...points].sort((a, b) => (nodeById.get(b.id)?.linkCount || 0) - (nodeById.get(a.id)?.linkCount || 0));

  for (const point of ordered) {
    const node = nodeById.get(point.id);
    if (!node) continue;
    const text = displayTitle(node.title);
    const width = textWidth(text);
    const offset = point.radius + GAP;
    const candidates: Box[] = [
      { x: point.x - width / 2, y: point.y + offset, width, height: HEIGHT },
      { x: point.x - width / 2, y: point.y - offset - HEIGHT, width, height: HEIGHT },
      { x: point.x + offset, y: point.y - HEIGHT / 2, width, height: HEIGHT },
      { x: point.x - offset - width, y: point.y - HEIGHT / 2, width, height: HEIGHT },
      { x: point.x + offset, y: point.y + offset, width, height: HEIGHT },
      { x: point.x - offset - width, y: point.y + offset, width, height: HEIGHT },
      { x: point.x + offset, y: point.y - offset - HEIGHT, width, height: HEIGHT },
      { x: point.x - offset - width, y: point.y - offset - HEIGHT, width, height: HEIGHT },
    ];
    const score = (box: Box) => {
      const outside = Math.max(0, -box.x) + Math.max(0, -box.y)
        + Math.max(0, box.x + box.width - wikiGraphBounds.width)
        + Math.max(0, box.y + box.height - wikiGraphBounds.height);
      const labelsOverlap = placed.reduce((total, other) => total + overlap(box, other), 0);
      const nodesOverlap = points.reduce((total, other) => {
        if (other.id === point.id) return total;
        return total + overlap(box, {
          x: other.x - other.radius - 5,
          y: other.y - other.radius - 5,
          width: (other.radius + 5) * 2,
          height: (other.radius + 5) * 2,
        });
      }, 0);
      return outside * 100 + labelsOverlap * 3 + nodesOverlap * 2;
    };
    const best = candidates.reduce((selected, candidate) => score(candidate) < score(selected) ? candidate : selected);
    placed.push(best);
    labels.push({ id: node.id, kind: node.kind, text, ...best });
  }
  return labels;
}
