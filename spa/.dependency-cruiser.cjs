/** @type {import('dependency-cruiser').IConfiguration} */
module.exports = {
  forbidden: [
    {
      name: 'domain-is-pure',
      severity: 'error',
      comment: 'Domain modules must remain pure and only import from src/domain or src/types.',
      from: {
        path: '^src/domain',
        pathNot: '\\.test\\.(ts|tsx)$',
      },
      to: {
        pathNot: ['^src/domain', '^src/types'],
      },
    },
    {
      name: 'no-internal-imports-from-outside',
      severity: 'error',
      comment: 'Modules under */internal/* are private; import through the feature public entry point.',
      from: {
        pathNot: '^src/$1/',
      },
      to: {
        path: '^src/([^/]+)/internal/',
      },
    },
    {
      name: 'no-ui-imports-in-core-layers',
      severity: 'error',
      comment: 'Core layers (stores, services, api, scheduling, utils) must not import UI components or renderers.',
      from: {
        path: '^src/(stores|services|api|scheduling|utils)',
        pathNot: '\\.test\\.(ts|tsx)$',
      },
      to: {
        path: '^src/(components|renderers)',
      },
    },
    {
      name: 'no-circular',
      severity: 'error',
      comment: 'Circular dependencies are forbidden.',
      from: {
        pathNot: '\\.test\\.(ts|tsx)$',
      },
      to: {
        circular: true,
      },
    },
  ],
  options: {
    doNotFollow: {
      path: ['node_modules'],
    },
    tsPreCompilationDeps: true,
    tsConfig: {
      fileName: 'tsconfig.app.json',
    },
    enhancedResolveOptions: {
      exportsFields: ['exports'],
      conditionNames: ['import', 'require', 'node', 'default'],
    },
  },
};
