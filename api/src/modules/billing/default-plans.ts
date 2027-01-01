/** Starting plans for a new installation. Admins edit them afterwards; these are never re-applied. */
export const DEFAULT_PLANS = [
  {
    name: 'Starter', description: 'For solo creators getting started.', monthlyPrice: 0, yearlyPrice: 0, isDefault: true, sortOrder: 0,
    limits: { workspaces: 1, socialAccounts: 3, membersPerWorkspace: 3, aiTokensPerMonth: 100_000 },
    features: ['Post scheduling and calendar', 'Media library', 'Analytics', 'Team members'],
  },
  {
    name: 'Creator Plus', description: 'For growing creators managing several platforms.', monthlyPrice: 2900, yearlyPrice: 29000, isPopular: true, sortOrder: 1,
    limits: { workspaces: 3, socialAccounts: 10, membersPerWorkspace: 10, aiTokensPerMonth: 1_000_000 },
    features: ['Everything in Starter', 'Room for a bigger team'],
  },
  {
    name: 'Agency', description: 'For agencies and teams with many clients.', monthlyPrice: 19900, yearlyPrice: 199000, sortOrder: 2,
    limits: { workspaces: null, socialAccounts: null, membersPerWorkspace: null, aiTokensPerMonth: 5_000_000 },
    features: ['Everything in Creator Plus', 'A separate workspace for every client'],
  },
];
