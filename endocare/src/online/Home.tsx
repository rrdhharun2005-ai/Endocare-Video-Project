import logo from '../renderer/endocare/ui/logo.png';

export const Home = () => (
  <div className="home">
    <header>
      <span className="brand"><img src={logo} alt="" width={28} height={28} />EndoCare</span>
      <a className="button primary" href="/sign-in">Sign in</a>
    </header>
    <main>
      <h1><span className="visually-hidden">EndoCare </span>Beta</h1>
      <div className="home-about">
        <p>EndoCare records every monitor in a procedure room at once and keeps them together as one case. Play all channels in step, cut what you don’t need, save pictures and export. The original recordings never change. Set up your own departments, procedures and channels, and share cases only with your team.</p>
        <a className="button primary" href="/register">Create an account</a>
      </div>
    </main>
    <footer><a href="/what-the-doctor-asked-for">What the doctor asked for</a><a href="/privacy.html">Privacy</a><a href="/terms.html">Terms</a></footer>
  </div>
);
