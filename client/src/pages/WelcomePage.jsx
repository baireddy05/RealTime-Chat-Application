import { Link } from "react-router-dom";
import { ArrowRight, Moon, Sun } from "lucide-react";
import { useThemeStore } from "../store/useThemeStore";
import PulseBackdrop from "../components/PulseBackdrop";
import PulseLogo from "../components/PulseLogo";

export default function WelcomePage() {
  const theme = useThemeStore((s) => s.theme);
  const toggleTheme = useThemeStore((s) => s.toggleTheme);
  const dark = theme === "dark";

  return (
    <div data-welcome>
      <PulseBackdrop />
      <header>
        <PulseLogo alt="" />
        <span>Pulse</span>
        <button onClick={toggleTheme} title={dark ? "Switch to Light Mode" : "Switch to Dark Mode"} type="button" aria-label={dark ? "Switch to Light Mode" : "Switch to Dark Mode"}>
          {dark ? <Sun size={21} /> : <Moon size={21} />}
        </button>
      </header>
      <main>
        <h1>Stay in touch<br />with <span>Pulse</span></h1>
        <p>Messages, voice notes and group calls, all in one place.</p>
        <div>
          <Link to="/login">Sign In <ArrowRight size={18} /></Link>
          <Link to="/signup">Create Account</Link>
        </div>
      </main>
      <footer>Created by <strong>Byreddy Rithwik Reddy</strong></footer>
    </div>
  );
}
