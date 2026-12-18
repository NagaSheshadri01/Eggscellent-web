export default function HomePage() {
  return (
    <div className="storefront-outer">
      <main className="storefront-frame">
        <header className="flex items-center justify-between border-b border-line bg-white px-4 py-3 shadow-header">
          <span className="font-display text-lg font-extrabold text-forest">Eggscellent</span>
          <span className="rounded-md bg-pale-green px-3 py-1 text-xs font-semibold text-forest">
            Sahasra Group
          </span>
        </header>
        <section className="storefront-section">
          <h1 className="storefront-hero-title">Fresh eggs, delivered to your door.</h1>
          <p className="mt-3 text-sm text-muted">
            Eggs from Sahasra Group, delivered in Telangana. Our catalog is on its way.
          </p>
          <span className="mt-5 inline-block rounded-pill bg-gold px-5 py-2 text-sm font-bold text-forest">
            Coming soon
          </span>
        </section>
      </main>
    </div>
  );
}
