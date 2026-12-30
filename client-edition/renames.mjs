// Final names. Applied to file paths and to the text of files taken from the
// main app (files in overlay/ already use them).
export const PATHS = [
  ['frontend/src/pages/clientAdmin/ClientAdmin', 'frontend/src/pages/admin/Admin'],
  ['frontend/src/pages/public/DeploymentHome.jsx', 'frontend/src/pages/public/Home.jsx'],
  ['backend/domain/clientAdmin/', 'backend/domain/admin/'],
];
export const TEXT = [
  [/components\/clientAdmin\/ClientAdminShell/g, 'components/admin/AdminPanel'],
  [/ClientAdminShell/g, 'AdminPanel'],
  [/ClientAdmin/g, 'Admin'],
  [/clientAdmin/g, 'admin'],
  [/DeploymentHome/g, 'Home'],
  [/AccountStatusBanner/g, 'LicenceBanner'],
  [/lib\/accountStatus\.js/g, 'lib/licence.js'],
  [/useAccountStatus/g, 'useLicence'],
  [/this account is read-only/g, 'this site is read-only'],
  [/link may belong to another account/g, 'link may be wrong'],
];
