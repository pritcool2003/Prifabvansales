/**
 * The VanSales vendor's licence-signing PUBLIC key (Ed25519, PEM). Licences are checked against this key only, so a customer
 * cannot issue his own. Generate the key pair once with `node scripts/licence-keygen.js <folder outside the repo>` and paste
 * the printed public key here (the private key never goes into the repository).
 *
 * null = licensing not set up yet: every module is on and /api/licence reports status NOT_CONFIGURED.
 */
module.exports = null;
