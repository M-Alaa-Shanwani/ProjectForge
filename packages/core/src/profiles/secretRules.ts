/** Secret rules a stack adds to the general ones. No imports: the config stage loads this file. */
export interface StackSecretRules {
  /** Key paths whose value is used only inside the project: regenerate. */
  internal: RegExp[];
  /** Key paths of seeded development values: report only. */
  devDefaultKeys: RegExp[];
  /** Template values in lower case: not a client's credential. */
  devDefaultValues: string[];
}

export const ABP_SECRET_RULES: StackSecretRules = {
  internal: [/passphrase$/i, /(^|:)(openiddict|identityserver)(:.*)?:clientsecret$/i],
  devDefaultKeys: [/(^|:)(default)?admin(user)?password$/i],
  devDefaultValues: ['1q2w3e*'],
};

/** Every built-in stack's rules apply to every project: a key says by itself what it is. */
export const STACK_SECRET_RULES: readonly StackSecretRules[] = [ABP_SECRET_RULES];
