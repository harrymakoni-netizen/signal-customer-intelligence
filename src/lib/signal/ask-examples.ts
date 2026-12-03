// Example questions for Ask SIGNAL and the WhatsApp staff bot: different for each role and each screen, so a
// Relationship Manager, the Marketing Head and a Branch Manager never see the same suggestions. Every example is
// a question the reports can answer, or a general question the assistant answers in plain words.
import type { RoleCode } from "./role-names";

type Screen = "home" | "reports" | "profile" | "scenarios";

const EXAMPLES: Partial<Record<RoleCode, Partial<Record<Screen, string[]>>>> = {
  rm: {
    home: [
      "How many of my customers are high-risk this month?",
      "How many of my customers are in early warning?",
      "Which products fit my customers best?",
    ],
    reports: [
      "How much fee revenue is at risk in my portfolio?",
      "How is churn into dormancy moving in my portfolio?",
      "How many of my customers should I contact this week?",
    ],
    profile: [
      "What does 'unusual for them' mean?",
      "How should I open a call with a customer who has gone quiet?",
      "What does 'stopped suddenly' tell me?",
    ],
    scenarios: [
      "Why does an open complaint block a product offer?",
      "What is an early warning?",
      "Who approves a product offer?",
    ],
  },
  supervisor: {
    home: [
      "How many high-risk customers are in my branch this week?",
      "How many customers in my branch are in each alert stage?",
      "How much fee revenue is at risk in my branch?",
    ],
    reports: [
      "How is churn into dormancy moving for SME customers in my branch?",
      "How many customers should my branch contact this month?",
      "Which products fit the most customers in my branch?",
    ],
    profile: [
      "What should I check before approving an offer?",
      "Why can't I approve my own proposal?",
      "What does 'revenue at risk' mean?",
    ],
    scenarios: [
      "How does the four-eyes approval work?",
      "When is a customer counted as dormant?",
      "What happens after I approve an offer?",
    ],
  },
  viewer: {
    home: [
      "Which products fit the most customers?",
      "How is churn into dormancy moving for Retail customers?",
      "How much fee revenue is at risk in each branch?",
    ],
    reports: [
      "How many SME customers fit a product?",
      "How did churn into dormancy move in ZiG accounts?",
      "How many high-risk customers are there this month?",
    ],
  },
  executive: {
    home: [
      "How much fee revenue did we lose to dormancy this year?",
      "How many customers are in each alert stage across the bank?",
      "How much fee revenue is at risk across the bank?",
    ],
    reports: [
      "How is churn into dormancy moving in USD accounts?",
      "Which branch has the most fee revenue at risk?",
      "How many customers should the bank contact this month?",
    ],
  },
};

/** The examples for this role on this screen; screens without their own list use the role's home list. */
export function examplesFor(role: string | undefined, screen?: string): string[] {
  const byScreen = EXAMPLES[role as RoleCode];
  if (!byScreen) return [];
  return byScreen[screen as Screen] ?? byScreen.home ?? [];
}
