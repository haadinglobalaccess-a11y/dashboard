import { get } from '../db.js';

// Personal storage has no administrative or department override.
export function ownsPersonal(actor, id) {
  return !!get('SELECT id FROM personal_items WHERE id = ? AND owner_id = ?', id, actor.id);
}
export function viewsPersonal(actor, id) {
  return !!get(`SELECT p.id FROM personal_items p WHERE p.id = ? AND
    (p.owner_id = ? OR EXISTS (SELECT 1 FROM personal_shares s WHERE s.item_id = p.id AND s.user_id = ?))`, id, actor.id, actor.id);
}
