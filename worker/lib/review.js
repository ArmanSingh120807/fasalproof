// A work list for the officer. No check can change a claim's workflow status.
export function planReview(claim, checks, now = Date.now()) {
  const reasons = [];
  if (checks.duplicate === 'flagged') reasons.push('Compare repeated files');
  if (claim.web_state==='flagged') reasons.push('Inspect possible public image matches');
  if (claim.cause_level==='weak' || claim.notes_level==='weak') reasons.push('Compare reported damage with photo observations');
  if (claim.weather_level==='weak') reasons.push('Check the local weather against the incident');
  if (checks.location === 'outside_range') reasons.push('Check distance from farm pin');
  if (checks.ai === 'stale') reasons.push('Review replacement photos');
  if (checks.ai === 'available' && claim.unclear_views?.length) {
    reasons.push('Check unclear views — ' + claim.unclear_views.join(', '));
  }
  const notes = [];
  if (['unavailable', 'uncertain', 'approximate'].includes(checks.location)) notes.push('Location imprecise or missing');
  if (checks.weather === 'unavailable') notes.push('Weather unavailable');
  if (!claim.policy_ref) notes.push('No policy reference');
  const criteria = [
    ['Four photo pairs', claim.reference_count === 4 && claim.report_count === 4],
    ['Policy PDF attached', Boolean(claim.has_pdf)],
    ['Report pin included', Boolean(claim.has_pin)],
    ['Weather available', checks.weather === 'available'],
    ['No repeated files detected locally', checks.duplicate === 'none_found']
  ].map(([label,met]) => ({label,met}));
  const rating = {score:criteria.filter(item=>item.met).length,criteria};
  const result = (rank, label, action) => ({
    rank, label, action, reasons, notes, rating, demoPhotos:Boolean(claim.demo_photos),
    signals:{web:claim.web_state || null,photo:claim.cause_level || null,notes:claim.notes_level || null,weather:claim.weather_level || null}
  });
  if (claim.status === 'Approval recommended') return result(4, 'Reviewed', 'View demo recommendation');
  if (claim.status === 'Evidence requested') return result(3, 'Waiting', 'Await requested photos');
  if (claim.status === 'Inspection required') return result(0, 'Follow up', 'Record field inspection notes');
  if (now - Date.parse(claim.created_at) >= 86400000) {
    return result(0, 'Follow up', 'Open for at least 24 hours');
  }
  if (reasons.length) return result(1, 'Check evidence', reasons[0]);
  return result(2, 'Ready to review', 'Compare the four field views');
}

export function reviewOrder(a, b) {
  return a.review.rank - b.review.rank || Date.parse(a.created_at) - Date.parse(b.created_at)
    || a.id.localeCompare(b.id);
}
