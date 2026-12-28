// The examples that come with the app, in the order to look at them. The recordings are in
// internal/sample.
export const EXAMPLES = ['pool', 'pipeline', 'sieve', 'mutex', 'leak', 'cancel'] as const

export type ExampleId = (typeof EXAMPLES)[number]
