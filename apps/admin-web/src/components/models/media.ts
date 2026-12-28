export type Rate = { resolution: string; input: number; output: number };
export type Card = Rate & { unit: string; currency: string; tiers: Rate[] };
export type Video = {
  protocol: string;
  resolution: string;
  ratio: string;
  duration: number | null;
  maxDuration: number;
  firstFrame: boolean;
  operations?: string[];
  temporaryUpload?: boolean;
  interval: number;
  timeout: number;
  extra: string;
} & Record<string, any>;
export type Media = { imageRate?: Card; videoRate?: Card; video?: Video };
export const hasContext = (caps: string[]) => caps.some((c) => ['chat', 'text'].includes(c));
export const tokenPricing = (caps: string[]) =>
  caps.some((c) => !['image_generation', 'video_generation'].includes(c));
export const customFields = {
  submit: '/videos',
  query: '/videos/{task_id}',
  taskPath: 'id',
  statusPath: 'status',
  urlPath: 'url',
  secondsPath: 'duration',
  success: 'completed,succeeded',
  failure: 'failed,canceled,cancelled',
  promptField: 'prompt',
  imageField: 'image',
  videoField: 'video_url',
  operationField: 'operation',
};
export function defaults(protocol: string): Video {
  return {
    protocol,
    resolution: '',
    ratio: '',
    duration: null,
    maxDuration: 45,
    firstFrame: false,
    operations: [],
    temporaryUpload: false,
    interval: 10,
    timeout: 1800,
    extra: '',
    ...customFields,
  };
}
