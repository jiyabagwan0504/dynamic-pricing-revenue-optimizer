module.exports = {
  plugins: {
    // This tells the build system to run the Tailwind CSS processor.
    // Since we patched the 'tailwindcss' package, we must use this name.
    tailwindcss: {},
    
    // This adds vendor prefixes (-webkit-, -moz-) for better browser compatibility.
    autoprefixer: {},
  },
};