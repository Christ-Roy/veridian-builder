export const organizationSchema = {
    "@context": "https://schema.org",
    "@type": "Organization",
    name: "Veridian Builder",
    url: "https://onlook.com/",
    logo: "https://onlook.com/favicon.ico",
    sameAs: [
        "https://github.com/onlook-dev/onlook",
        "https://twitter.com/onlookdev",
        "https://www.linkedin.com/company/onlook-dev/",
    ],
};

export const faqSchema = {
    "@context": "https://schema.org",
    "@type": "FAQPage",
    mainEntity: [
        {
            "@type": "Question",
            name: "What kinds of things can I design with Veridian Builder?",
            acceptedAnswer: {
                "@type": "Answer",
                text: "You can prototype, ideate, and create websites from scratch with Veridian Builder",
            },
        },
        {
            "@type": "Question",
            name: "Why would I use Veridian Builder?",
            acceptedAnswer: {
                "@type": "Answer",
                text: "When you design in Veridian Builder you design in the real product – in other words, the source of truth. Other products are great for ideating, but Veridian Builder is the only one that lets you design with the existing product and the only one that translates your designs to code instantly.",
            },
        },
        {
            "@type": "Question",
            name: "Who owns the code that I write with Veridian Builder?",
            acceptedAnswer: {
                "@type": "Answer",
                text: "The code you make with Veridian Builder is all yours. You can export it on your local machine or publish it to a custom domain.",
            },
        },
    ],
};
