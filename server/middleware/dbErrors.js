/**
 * Plain answers for the database errors a user can cause (2026-12-25). Editing or deleting a record that is gone, still in use, or
 * already exists used to answer "500 Internal server error". Returns true when it has answered.
 */
module.exports = function dbErrors(res, error) {
  if (res.headersSent || !error) return false;
  if (error.code === 'P2025') { res.status(404).json({ error: 'This record no longer exists', code: 'NOT_FOUND' }); return true; }
  if (error.code === 'P2003' || error.code === 'P2014') { res.status(409).json({ error: 'This record is linked to other records, so it cannot be saved or deleted like this', code: 'LINKED_RECORD' }); return true; }
  if (error.code === 'P2002') { res.status(409).json({ error: 'A record with the same code or name already exists', code: 'DUPLICATE' }); return true; }
  if (error.name === 'PrismaClientValidationError' || error.code === 'P2000' || error.code === 'P2020') { console.warn('Rejected input:', String(error.message).split('\n').pop().slice(0, 200)); res.status(400).json({ error: 'Some of the details are missing or not valid', code: 'INVALID_INPUT' }); return true; }
  return false;
};
