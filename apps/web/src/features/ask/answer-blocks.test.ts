import type { ChatCitation } from '@evidence/shared';
import { describe, expect, it } from 'vitest';
import { answerBlocks, type Block, type Inline } from './answer-blocks';

/** Inlines as compact strings: text as is, `*text*` when flagged, `^` after a flag's end, `[n:verdict]`. */
function show(inlines: Inline[]): string {
  return inlines
    .map((inline) =>
      inline.type === 'cite'
        ? `[${String(inline.n)}:${inline.verdict ?? '-'}]`
        : `${inline.bold ? '**' : ''}${inline.code ? '`' : ''}${inline.flagged ? `*${inline.text}*` : inline.text}${inline.code ? '`' : ''}${inline.bold ? '**' : ''}${inline.flagEnd ? '^' : ''}`,
    )
    .join('');
}

function render(blocks: Block[]): string[] {
  return blocks.map((block) => {
    if (block.type === 'heading') return `h: ${show(block.inlines)}`;
    if (block.type === 'list') {
      return `${block.ordered ? 'ol' : 'ul'}: ${block.items.map(show).join(' | ')}`;
    }
    return `p: ${block.lines.map(show).join(' / ')}`;
  });
}

/** The citation of `n` for the sentence `sentence` of `answer`. */
function cite(
  answer: string,
  sentence: string,
  n: number,
  verdict: ChatCitation['verdict'],
): ChatCitation {
  const start = answer.indexOf(sentence);
  if (start === -1) throw new Error(`"${sentence}" isn't in the answer`);
  return { n, sentenceStart: start, sentenceEnd: start + sentence.length, verdict };
}

describe('answerBlocks', () => {
  it('turns markers into chips with their verdicts', () => {
    const answer = 'Leave is 16 weeks [1]. It is paid [2][3].';
    const citations = [
      cite(answer, 'Leave is 16 weeks [1].', 1, 'supported'),
      cite(answer, 'It is paid [2][3].', 2, 'partial'),
      cite(answer, 'It is paid [2][3].', 3, 'supported'),
    ];
    expect(render(answerBlocks(answer, citations))).toEqual([
      'p: Leave is 16 weeks[1:supported]. It is paid[2:partial][3:supported].',
    ]);
  });

  it('shows chips without verdicts while streaming, and hides a marker still arriving', () => {
    expect(
      render(answerBlocks('Leave is 16 weeks [1]. It is paid [', null, { streaming: true })),
    ).toEqual(['p: Leave is 16 weeks[1:-]. It is paid ']);
    expect(render(answerBlocks('It is paid [1, 2', null, { streaming: true }))).toEqual([
      'p: It is paid ',
    ]);
  });

  it('flags a sentence whose citation does not hold, with the warning after its markers', () => {
    const answer = 'Leave is 20 weeks [1]. It is paid [2].';
    const citations = [
      cite(answer, 'Leave is 20 weeks [1].', 1, 'unsupported'),
      cite(answer, 'It is paid [2].', 2, 'supported'),
    ];
    expect(render(answerBlocks(answer, citations))).toEqual([
      'p: *Leave is 20 weeks*[1:unsupported]*.*^ It is paid[2:supported].',
    ]);
  });

  it('flags a number that matches no source, and gives markers after the stop to the sentence before', () => {
    const answer = 'Leave is 16 weeks. [9] You can split it [1].';
    const citations = [
      cite(answer, 'Leave is 16 weeks.', 9, 'invalid_source'),
      cite(answer, 'You can split it [1].', 1, 'supported'),
    ];
    expect(render(answerBlocks(answer, citations))).toEqual([
      'p: *Leave is 16 weeks.*^[9:invalid_source] You can split it[1:supported].',
    ]);
  });

  it('gives a marker right after the stop, with no space, its sentence’s verdict', () => {
    const answer = 'Leave is 16 weeks.[2] You can split it.[1]';
    const citations = [
      cite(answer, 'Leave is 16 weeks.', 2, 'supported'),
      cite(answer, 'You can split it.', 1, 'unsupported'),
    ];
    expect(render(answerBlocks(answer, citations))).toEqual([
      'p: Leave is 16 weeks.[2:supported] *You can split it.*^[1:unsupported]',
    ]);
  });

  it('reads lists, headings, bold, paragraphs and [1, 3]', () => {
    const answer =
      '### Options\nTwo **options**:\n- Take it at once [1]\n- Split it [1, 3]\n\n1. First\n2. Second\n\nAsk HR.';
    expect(render(answerBlocks(answer, null))).toEqual([
      'h: Options',
      'p: Two **options**:',
      'ul: Take it at once[1:-] | Split it[1:-][3:-]',
      'ol: First | Second',
      'p: Ask HR.',
    ]);
  });

  it('keeps brackets inside inline code as text', () => {
    expect(render(answerBlocks('Run `items[1]` first [2].', null))).toEqual([
      'p: Run `items[1]` first[2:-].',
    ]);
  });

  it('keeps offsets: flagged text matches the checked sentence exactly, inside a list', () => {
    const answer = 'Options:\n- Take it at once [1]\n- Split it [2]';
    const citations = [
      cite(answer, '- Take it at once', 1, 'supported'),
      cite(answer, '- Split it', 2, 'unsupported'),
    ];
    expect(render(answerBlocks(answer, citations))).toEqual([
      'p: Options:',
      'ul: Take it at once[1:supported] | *Split it*^[2:unsupported]',
    ]);
  });
});
