import { CatalogSection } from '@/components/CatalogSection'
import { CopyButton } from '@/components/CopyButton'
import { HeroCanvas } from '@/components/HeroCanvas'

export default function HomePage() {
  return (
    <>
      <header className="navbar">
        <div className="container nav-inner">
          <a href="#top" className="brand">
            <img src="/harpy-logo.png" alt="Harpy AI" width={36} height={36} style={{ borderRadius: '50%', objectFit: 'cover' }} />
            <span>Harpy AI</span>
          </a>

          <nav className="nav-links" aria-label="Primary">
            <a href="#features">Features</a>
            <a href="#catalog">Docs &amp; Catalog</a>
            <a href="#architecture">Architecture</a>
            <a href="#security">Security</a>
            <a href="#pricing">Pricing</a>
            <a href="#faq">FAQ</a>
          </nav>

          <div className="nav-actions">
            <a href="#catalog" className="btn btn-ghost btn-sm">Explore Docs</a>
            <a href="/app" className="btn btn-primary btn-sm">Open Dashboard</a>
          </div>
        </div>
      </header>

      <main id="top">
        <section className="hero">
          <HeroCanvas />
          <div className="hero-glow" aria-hidden="true" />
          <div className="container hero-grid">
            <div className="hero-content">
              <div className="pill-badge">
                <span className="pulse-dot" />
                <span>Harpy AI Platform • Agentic Engineering Documentation</span>
              </div>

              <h1 className="hero-title">
                The operating layer<br />
                for <span className="gradient-text">Harpy AI</span> agents.
              </h1>

              <p className="hero-subtitle">
                Skills, memory, planning, and security. Give your coding agents a shared
                way to work—before jumping straight into the dashboard chat.
              </p>

              <div className="hero-ctas">
                <a href="/app" className="btn btn-primary btn-lg">Open Dashboard →</a>
                <a href="#catalog" className="btn btn-secondary btn-lg">Explore the tools</a>
              </div>

              <div className="cli-box">
                <span className="cli-label">Quick start — CLI &amp; Headless</span>
                <div className="cli-row">
                  <code><span className="cli-prompt">$</span> pnpm dsh --profile headless &quot;audit and ship&quot;</code>
                  <CopyButton text='pnpm dsh --profile headless "audit and ship"' />
                </div>
              </div>

              <div className="stats-grid">
                <div className="stat-card"><div className="stat-value">40+</div><div className="stat-label">Modular Packages</div></div>
                <div className="stat-card"><div className="stat-value">100%</div><div className="stat-label">Plugin-First Cordis</div></div>
                <div className="stat-card"><div className="stat-value">24/7</div><div className="stat-label">Sandboxed Execution</div></div>
                <div className="stat-card"><div className="stat-value">0ms</div><div className="stat-label">Cold-Start Docs</div></div>
              </div>
            </div>

            <div className="hero-art-frame">
              <img src="/harpy-art.jpg" alt="The Harpy of Lorch — Classical Engraving" className="hero-art-img" />
              <div className="hero-art-caption">The Harpy of Lorch • Swift Spirit of Execution</div>
            </div>
          </div>
        </section>

        <section id="features" className="section">
          <div className="container">
            <div className="section-eyebrow">Working Practices</div>
            <h2 className="section-title">Your repo. Your working practices.</h2>

            <div className="split-showcase">
              <div className="terminal-card">
                <div className="terminal-bar">
                  <span className="dot red" /><span className="dot yellow" /><span className="dot green" />
                  <span className="terminal-title">harpy-audit — workspace</span>
                </div>
                <pre className="terminal-body">
                  <code>
                    <span className="t-muted">$</span> harpy verify --surface packages/core{'\n'}
                    <span className="t-accent">▸</span> Loading Cordis plugin graph... <span className="t-ok">done (14ms)</span>{'\n'}
                    <span className="t-accent">▸</span> Checking session projections... <span className="t-ok">valid</span>{'\n'}
                    <span className="t-accent">▸</span> Running sandboxed unit suite... <span className="t-ok">42/42 passed</span>{'\n'}
                    <span className="t-muted">Ready to open dashboard or export PR.</span>
                  </code>
                </pre>
              </div>

              <div>
                <h3>Turn project history into guidance.</h3>
                <p>
                  Connect your repository, review the practices Harpy AI discovers,
                  and keep useful guidance with your code—so every developer and agent
                  starts with full context.
                </p>
                <a href="#catalog" className="text-link">Browse all workflows →</a>
              </div>
            </div>
          </div>
        </section>

        <section className="section section-alt">
          <div className="container">
            <div className="section-eyebrow">Inside the Toolkit</div>
            <h2 className="section-title">Useful from the first task.</h2>
            <div className="bento-grid">
              <article className="bento-card">
                <div className="bento-tag">Agent</div>
                <h3>Review a change.</h3>
                <p>A repeatable code-review and verification process with clear ownership and zero guesswork.</p>
                <a href="#catalog" className="text-link">Read the agent docs →</a>
              </article>
              <article className="bento-card">
                <div className="bento-tag">Skill</div>
                <h3>Check the security surface.</h3>
                <p>Work through permissions, inputs, and exposed secrets inside isolated sandboxes.</p>
                <a href="#security" className="text-link">Open security guide →</a>
              </article>
              <article className="bento-card">
                <div className="bento-tag">Learning</div>
                <h3>Keep what works.</h3>
                <p>Review recurring lessons and session projections before promoting them to team defaults.</p>
                <a href="#architecture" className="text-link">Explore architecture →</a>
              </article>
            </div>
          </div>
        </section>

        <section id="architecture" className="section">
          <div className="container">
            <div className="section-eyebrow">Planning &amp; Coordination</div>
            <h2 className="section-title">See the work. Shape what happens next.</h2>
            <div className="dual-grid">
              <div className="visual-card">
                <div className="visual-stage">
                  <div className="node-graph">
                    <div className="node active">Goal</div>
                    <div className="edge" />
                    <div className="node">Plan</div>
                    <div className="edge" />
                    <div className="node">Verify</div>
                  </div>
                </div>
                <h3>Plan Canvas</h3>
                <p>Visualize multi-step agent plans, inspect dependencies, and steer execution before a single file is touched.</p>
              </div>
              <div className="visual-card">
                <div className="visual-stage">
                  <div className="telemetry-rows">
                    <div className="t-row"><span>session-core</span><span className="badge-ok">running</span></div>
                    <div className="t-row"><span>sandbox-exec</span><span className="badge-ok">isolated</span></div>
                    <div className="t-row"><span>mcp-bridge</span><span className="badge-warn">standby</span></div>
                  </div>
                </div>
                <h3>Control Pane</h3>
                <p>A live view across sessions, background tasks, and tool calls in one unified operator interface.</p>
              </div>
            </div>
          </div>
        </section>

        <CatalogSection />

        <section id="security" className="section">
          <div className="container">
            <div className="split-showcase">
              <div>
                <div className="section-eyebrow">Harpy Shield</div>
                <h2>Understand what your agents can reach.</h2>
                <p>
                  Inspect configurations, permissions, hooks, and MCP connections.
                  Open the findings, understand the risk, and decide what to change.
                </p>
                <a href="/app" className="btn btn-secondary btn-lg">Launch Security Audit</a>
              </div>
              <div className="shield-card">
                <div className="radar-ring" />
                <div className="shield-core">
                  <svg width="40" height="40" viewBox="0 0 24 24" fill="none">
                    <path d="M12 2L4 5v6.09c0 5.05 3.41 9.76 8 10.91 4.59-1.15 8-5.86 8-10.91V5l-8-3z" stroke="#FF7A59" strokeWidth="1.8" />
                    <path d="M9 12l2 2 4-4" stroke="#34D399" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
                  </svg>
                  <span>Sandbox Active</span>
                </div>
              </div>
            </div>
          </div>
        </section>

        <section id="pricing" className="section section-light">
          <div className="container">
            <div className="section-eyebrow dark">Plans</div>
            <h2 className="section-title dark">Start with the toolkit. Grow from there.</h2>
            <div className="pricing-grid">
              <div className="price-card">
                <div className="price-tier">Open Source</div>
                <div className="price-amount">$0</div>
                <p>Core skills, CLI, and local agent workflows for individual developers.</p>
                <a href="#catalog" className="btn btn-dark btn-full">Get the toolkit</a>
              </div>
              <div className="price-card featured">
                <div className="price-tier">Harpy Pro</div>
                <div className="price-amount">$19<span>/mo</span></div>
                <p>Shared team projections, cloud sandboxes, and deeper repository guidance.</p>
                <a href="/app" className="btn btn-primary btn-full">Open Dashboard</a>
              </div>
              <div className="price-card">
                <div className="price-tier">Enterprise</div>
                <div className="price-amount">Custom</div>
                <p>Dedicated deployment, custom policy gates, and security reviews for your org.</p>
                <a href="#faq" className="btn btn-dark btn-full">Talk to us</a>
              </div>
            </div>
          </div>
        </section>

        <section id="faq" className="section">
          <div className="container faq-container">
            <h2 className="section-title">Questions before you begin.</h2>
            <div className="faq-list">
              <details className="faq-item">
                <summary>Why does Harpy AI show documentation before the dashboard chat?</summary>
                <p>New visitors can understand the architecture, security model, and available skills first, then launch the dashboard when ready.</p>
              </details>
              <details className="faq-item">
                <summary>How is Harpy AI structured?</summary>
                <p>It is built on a modular Cordis plugin architecture with isolated sandboxes, typed session projections, and reusable skills.</p>
              </details>
              <details className="faq-item">
                <summary>Can I run the toolkit locally without cloud dependencies?</summary>
                <p>Yes. Every core package and CLI profile runs locally from source with full control over your keys and workspace.</p>
              </details>
            </div>
          </div>
        </section>
      </main>

      <footer className="footer">
        <div className="container footer-inner">
          <div>
            <div className="brand">Harpy AI</div>
            <p className="footer-note">The agentic engineering platform &amp; documentation portal.</p>
          </div>
          <div className="footer-links">
            <a href="#features">Features</a>
            <a href="#catalog">Docs &amp; Catalog</a>
            <a href="#security">Security</a>
            <a href="/app">Dashboard</a>
          </div>
        </div>
      </footer>
    </>
  )
}
