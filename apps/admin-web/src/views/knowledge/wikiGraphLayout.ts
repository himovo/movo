import { graphNodeRadius } from './graphUsageSize';
import type { WikiGraphData } from '@/api/knowledge-wiki';

export interface GraphPoint { id: string; x: number; y: number; radius: number }

const WIDTH = 1800;
const HEIGHT = 1200;

export function layoutWikiGraph(graph: WikiGraphData): GraphPoint[] {
  const nodes = graph.nodes;
  const sparse = nodes.length < 60;
  const index = new Map(nodes.map((node, position) => [node.id, position]));
  const points = nodes.map((node, position) => {
    const angle = position * 2.399963229728653;
    const distance = Math.sqrt((position + 1) / Math.max(nodes.length, 1)) * (sparse ? 690 : 510);
    const ringOffset = node.kind === 'summary' ? -100 : node.kind === 'entity' ? 80 : 0;
    return {
      id: node.id,
      x: WIDTH / 2 + Math.cos(angle) * (distance + ringOffset),
      y: HEIGHT / 2 + Math.sin(angle) * (distance + ringOffset),
      vx: 0,
      vy: 0,
      radius: graphNodeRadius(node.linkCount, node.usage),
    };
  });
  const edges = graph.edges.flatMap(edge => {
    const source = index.get(edge.source);
    const target = index.get(edge.target);
    return source === undefined || target === undefined ? [] : [[source, target] as const];
  });
  for (let tick = 0; tick < 70; tick += 1) {
    for (let left = 0; left < points.length; left += 1) {
      for (let right = left + 1; right < points.length; right += 1) {
        const a = points[left];
        const b = points[right];
        const dx = a.x - b.x;
        const dy = a.y - b.y;
        const distanceSquared = Math.max(dx * dx + dy * dy, 100);
        const force = Math.min(1.4, (sparse ? 8000 : 3400) / distanceSquared);
        a.vx += dx * force / Math.sqrt(distanceSquared);
        a.vy += dy * force / Math.sqrt(distanceSquared);
        b.vx -= dx * force / Math.sqrt(distanceSquared);
        b.vy -= dy * force / Math.sqrt(distanceSquared);
      }
    }
    for (const [source, target] of edges) {
      const a = points[source];
      const b = points[target];
      const dx = b.x - a.x;
      const dy = b.y - a.y;
      const distance = Math.max(Math.hypot(dx, dy), 1);
      const force = (distance - (sparse ? 340 : 195)) * 0.0015;
      a.vx += dx / distance * force;
      a.vy += dy / distance * force;
      b.vx -= dx / distance * force;
      b.vy -= dy / distance * force;
    }
    for (const point of points) {
      point.vx = (point.vx + (WIDTH / 2 - point.x) * 0.00018) * 0.82;
      point.vy = (point.vy + (HEIGHT / 2 - point.y) * 0.00018) * 0.82;
      point.x = Math.max(35, Math.min(WIDTH - 35, point.x + point.vx));
      point.y = Math.max(35, Math.min(HEIGHT - 35, point.y + point.vy));
    }
  }
  return points.map(({ id, x, y, radius }) => ({ id, x, y, radius }));
}

export const wikiGraphBounds = { width: WIDTH, height: HEIGHT };
