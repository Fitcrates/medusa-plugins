import { createCipheriv, createDecipheriv, createHash, hkdfSync, randomBytes } from "node:crypto"

// The key comes from the application's secret, so there is nothing more to configure.
// After that secret changes, the account has to be connected again anyway.
const key = (secret: string) => Buffer.from(hkdfSync("sha256", secret, "", "medusa-plugin-furgonetka/tokens", 32))

export function encrypt(value: string, secret: string): string {
  const iv = randomBytes(12)
  const cipher = createCipheriv("aes-256-gcm", key(secret), iv)
  const body = Buffer.concat([cipher.update(value, "utf8"), cipher.final()])
  return [iv, cipher.getAuthTag(), body].map((part) => part.toString("base64url")).join(".")
}

export function decrypt(value: string, secret: string): string | null {
  try {
    const [iv, tag, body] = value.split(".").map((part) => Buffer.from(part, "base64url"))
    const decipher = createDecipheriv("aes-256-gcm", key(secret), iv)
    decipher.setAuthTag(tag)
    return Buffer.concat([decipher.update(body), decipher.final()]).toString("utf8")
  } catch {
    return null
  }
}

export const sha256 = (value: string) => createHash("sha256").update(value).digest("hex")
