import { createSign, generateKeyPairSync } from "node:crypto"
import { readSnsMessage, recordSesEvent, snsUrl, verifySns, type SnsMessage } from "../events"
import type { Newsletter } from "../newsletter"

const TOPIC = "arn:aws:sns:eu-central-1:123456789012:ses"
/** Stands for Amazon's key. A public key is checked the same way as the certificate that Amazon sends. */
const { privateKey, publicKey } = generateKeyPairSync("rsa", {
  modulusLength: 2048,
  privateKeyEncoding: { type: "pkcs8", format: "pem" },
  publicKeyEncoding: { type: "spki", format: "pem" },
})

function signed(message: Partial<SnsMessage> = {}, version = "2"): SnsMessage {
  const body = { Type: "Notification", MessageId: "1", TopicArn: TOPIC, Message: "{}", Timestamp: "2026-12-29T00:00:00Z", ...message } as SnsMessage
  const text = ["Message", "MessageId", "Timestamp", "TopicArn", "Type"].map((key) => `${key}\n${body[key as keyof SnsMessage]}\n`).join("")
  const Signature = createSign(version === "2" ? "RSA-SHA256" : "RSA-SHA1").update(text).sign(privateKey, "base64")
  return { ...body, SignatureVersion: version, Signature, SigningCertURL: "https://sns.eu-central-1.amazonaws.com/cert.pem" }
}

describe("SNS", () => {
  const open = jest.spyOn(globalThis, "fetch").mockImplementation(async () => new Response(publicKey))
  afterAll(() => open.mockRestore())

  it("accepts what Amazon signed for this topic", async () => {
    expect(await verifySns(signed(), TOPIC)).toBe(true)
    expect(await verifySns(signed({}, "1"), TOPIC)).toBe(true)
  })

  it("refuses a changed message, another topic and a certificate from elsewhere", async () => {
    expect(await verifySns({ ...signed(), Message: '{"eventType":"Complaint"}' }, TOPIC)).toBe(false)
    expect(await verifySns(signed({ TopicArn: `${TOPIC}2` }), TOPIC)).toBe(false)
    expect(await verifySns({ ...signed(), SigningCertURL: "https://sns.eu-central-1.amazonaws.com.evil.com/cert.pem" }, TOPIC)).toBe(false)
  })

  it("opens only addresses of Amazon", () => {
    expect(snsUrl("https://sns.us-east-1.amazonaws.com/?Action=ConfirmSubscription")).not.toBeNull()
    for (const url of ["http://sns.us-east-1.amazonaws.com/", "https://evil.com/sns.us-east-1.amazonaws.com", "https://sns.us-east-1.amazonaws.com@evil.com/", "file:///etc/passwd", ""]) {
      expect(snsUrl(url)).toBeNull()
    }
  })

  it("reads text as well as JSON", () => {
    expect(readSnsMessage(JSON.stringify(signed()))?.TopicArn).toBe(TOPIC)
    expect(readSnsMessage("rubbish")).toBeNull()
    expect(readSnsMessage({ Type: "Notification" })).toBeNull()
  })
})

describe("events", () => {
  const record = jest.fn()
  const block = jest.fn()
  const newsletter = { campaigns: { record }, subscribers: { block } } as unknown as Newsletter
  const send = (event: object) => recordSesEvent(newsletter, JSON.stringify({ mail: { messageId: "m1", tags: { delivery: ["nldel_1"] } }, ...event }))
  beforeEach(() => jest.clearAllMocks())

  it("blocks an address that doesn't exist", async () => {
    await send({ eventType: "Bounce", bounce: { bounceType: "Permanent", bounceSubType: "General", timestamp: "2026-12-29T10:00:00.000Z", bouncedRecipients: [{ emailAddress: "Ola <a@b.pl>", status: "5.1.1", diagnosticCode: "smtp; 550 <a@b.pl> unknown" }] } })
    expect(record).toHaveBeenCalledWith({ type: "bounced", error: "General 5.1.1" }, { id: "nldel_1", message_id: "m1" })
    expect(block).toHaveBeenCalledWith(["a@b.pl"], "bounced", new Date("2026-12-29T10:00:00.000Z"))
  })

  it("keeps a subscriber whose mailbox is full", async () => {
    await send({ eventType: "Bounce", bounce: { bounceType: "Transient", bouncedRecipients: [{ emailAddress: "a@b.pl" }] } })
    expect(record).not.toHaveBeenCalled()
    expect(block).not.toHaveBeenCalled()
  })

  it("understands the older notifications too", async () => {
    await send({ notificationType: "Complaint", complaint: { complainedRecipients: [{ emailAddress: "a@b.pl" }] } })
    expect(block).toHaveBeenCalledWith(["a@b.pl"], "complained", undefined)
  })

  it("ignores the greeting of a new topic", async () => {
    await expect(recordSesEvent(newsletter, "Successfully validated SNS topic")).resolves.toBeUndefined()
  })
})
