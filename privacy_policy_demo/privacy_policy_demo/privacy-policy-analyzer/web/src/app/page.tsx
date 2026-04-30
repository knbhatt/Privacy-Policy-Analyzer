 "use client";

export default function Home() {
  return (
    <main style={{ maxWidth: 920, margin: "40px auto", padding: 16, lineHeight: 1.5 }}>
      <h2 style={{ margin: 0 }}>Privacy Policy Analyzer API</h2>
      <p style={{ marginTop: 8, color: "#444" }}>
        Use <code>/api/analyze</code> with JSON <code>{"{ pageUrl: \"https://example.com\" }"}</code>.
      </p>

      <section style={{ marginTop: 20, padding: 16, border: "1px solid #eee", borderRadius: 12 }}>
        <h3 style={{ marginTop: 0 }}>Quick test</h3>
        <form
          onSubmit={async (e) => {
            e.preventDefault();
            const form = e.currentTarget as HTMLFormElement;
            const input = form.elements.namedItem("url") as HTMLInputElement;
            const out = document.getElementById("out");
            if (!out) return;
            out.textContent = "Analyzing…";
            const res = await fetch("/api/analyze", {
              method: "POST",
              headers: { "content-type": "application/json" },
              body: JSON.stringify({ pageUrl: input.value })
            });
            out.textContent = JSON.stringify(await res.json(), null, 2);
          }}
        >
          <input
            name="url"
            placeholder="Paste a privacy policy URL"
            style={{
              width: "100%",
              padding: "10px 12px",
              borderRadius: 10,
              border: "1px solid #ddd",
              fontSize: 14
            }}
          />
          <button
            type="submit"
            style={{
              marginTop: 10,
              padding: "10px 12px",
              borderRadius: 10,
              border: "1px solid #111",
              background: "#111",
              color: "white",
              cursor: "pointer"
            }}
          >
            Analyze
          </button>
        </form>
        <pre
          id="out"
          style={{
            marginTop: 12,
            padding: 12,
            background: "#0b0f19",
            color: "#e6edf3",
            borderRadius: 12,
            overflow: "auto",
            fontSize: 12
          }}
        />
      </section>
    </main>
  );
}

