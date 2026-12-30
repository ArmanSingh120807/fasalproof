import { el } from '../lib/ui.js';

export function evidenceRating(review, compact = false) {
  if (!review?.rating) return null;
  const {score,criteria} = review.rating;
  return el('div',{className:compact ? 'rating compact' : 'rating'},
    el('div',{className:'rating-title'},
      el('strong',{},compact ? 'Evidence' : 'Evidence rating'),
      el('strong',{className:'rating-score'},score + ' / ' + criteria.length),
      review.demoPhotos ? el('span',{className:'demo-mark'},'AI demo photos') : null),
    el('div',{className:'rating-track','aria-hidden':'true'},
      criteria.map((_,i)=>el('span',{className:i<score?'filled':''}))),
    !compact && el('div',{className:'rating-checks'},criteria.map(({met,label})=>
      el('span',{className:met?'met':'unmet'}, met ? '✓ ' : '– ',label))),
    !compact && el('p',{className:'muted'},'One point per item. This describes the evidence available for review. It cannot determine crop loss, ownership or eligibility.',
      review.demoPhotos ? ' Reusing sample photos may flag repeated files.' : ''));
}
