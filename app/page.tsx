import Chat from "@/components/Chat";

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
            Take a breath. There&apos;s no checklist here. Tell me what just
            happened, in whatever shape it comes out.
          </p>
        </div>
        <Chat />
        <div className="note">
          We never sell your story, and we never train outsiders on your worst
          day.
        </div>
      </div>
    </div>
  );
}
