/** Pages a room admin can start from in the page editor. Each fits in the three packets a room sends. */
export interface PageTemplate {
  name: string
  /** One line for the template menu. */
  description: string
  /** What to change before publishing, shown once the template is in the editor. */
  hint: string
  source: string
}

export const PAGE_TEMPLATES: PageTemplate[] = [
  {
    name: 'Channel index',
    description: 'The hashtag channels on your mesh, with a line on each',
    hint: 'Swap the example channels for the ones people use on your mesh, then publish.',
    source: [
      '%theme bg=#123 fg=#eee accent=#fc6',
      '# Channels',
      'Where people talk around here. To join, add a hashtag channel by its exact name (case matters).',
      '## Local',
      '* Public: the one every radio has',
      '* #town: news, events, lost and found',
      '* #weather: conditions and warnings',
      '## Interests',
      '* #hiking: trail reports and meetups',
      '* #help: new to MeshCore? Ask here',
      '## Etiquette',
      'Keep it short. Everyone shares the airtime.',
    ].join('\n'),
  },
]
