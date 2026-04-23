# @repo/eslint-config

Shared ESLint configuration used across the monorepo. Extending the base keeps rules consistent between packages and apps.

## Usage

```js
// eslint.config.js
import base from '@repo/eslint-config/base';

export default [...base];
```
