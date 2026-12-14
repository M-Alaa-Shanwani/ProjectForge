import forge from 'node-forge';

/**
 * A new self-signed certificate (RSA 2048, SHA-256, 2 years) packed as PKCS#12 / .pfx and protected
 * by `passphrase`. Enough for OpenIddict signing/encryption in development and staging; production
 * certificates remain the deployer's choice.
 */
export function createSelfSignedPfx(commonName: string, passphrase: string): Buffer {
  const keys = forge.pki.rsa.generateKeyPair({ bits: 2048, e: 0x10001 });
  const cert = forge.pki.createCertificate();
  cert.publicKey = keys.publicKey;
  cert.serialNumber = '01' + forge.util.bytesToHex(forge.random.getBytesSync(15));
  cert.validity.notBefore = new Date();
  cert.validity.notAfter = new Date();
  cert.validity.notAfter.setFullYear(cert.validity.notBefore.getFullYear() + 2);
  const attrs = [{ name: 'commonName', value: commonName }];
  cert.setSubject(attrs);
  cert.setIssuer(attrs);
  cert.setExtensions([
    { name: 'basicConstraints', cA: false },
    { name: 'keyUsage', digitalSignature: true, keyEncipherment: true, dataEncipherment: true },
  ]);
  cert.sign(keys.privateKey, forge.md.sha256.create());

  const p12 = forge.pkcs12.toPkcs12Asn1(keys.privateKey, [cert], passphrase, { algorithm: '3des', friendlyName: commonName });
  return Buffer.from(forge.asn1.toDer(p12).getBytes(), 'binary');
}

/** True when `passphrase` opens the .pfx (used by tests and the post-clone check). */
export function pfxOpensWith(pfx: Buffer, passphrase: string): boolean {
  try {
    const asn1 = forge.asn1.fromDer(pfx.toString('binary'));
    forge.pkcs12.pkcs12FromAsn1(asn1, passphrase);
    return true;
  } catch {
    return false;
  }
}
