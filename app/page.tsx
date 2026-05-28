import VoiceChat from "@/components/VoiceChat";

const productName = process.env.NEXT_PUBLIC_PRODUCT_NAME || "Companion";

export default function Page() {
  return (
    <div className="page">
      <div className="shell">
        <div className="brand">
          <span>●</span> {productName}
        </div>
        <div className="intro">
          <h1>Today was the day, wasn&apos;t it.</h1>
          <p>
            You don&apos;t have to know where to start. Tap the circle and
            I&apos;ll go first.
          </p>
        </div>
        <VoiceChat />
        <div className="note">
          We never sell your story, and we never train outsiders on your worst
          day.
        </div>
      </div>
    </div>
  );
}
