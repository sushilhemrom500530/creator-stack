import { ValidateBy, ValidationOptions } from 'class-validator';

/** Limits free-form objects, which no other rule can describe. */
export const MaxJsonSize = (max: number, options?: ValidationOptions) => ValidateBy({
  name: 'maxJsonSize',
  constraints: [max],
  validator: {
    validate: (value) => { try { return JSON.stringify(value ?? null).length <= max; } catch { return false; } },
    defaultMessage: (args) => `${args?.property} is too large`,
  },
}, options);
