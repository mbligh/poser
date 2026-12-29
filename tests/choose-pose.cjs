// Shared UI helper for tests exercising the actual stock-pose picker.
module.exports=async function choosePose(page,id){
 await page.selectOption('#stock-pose',id);
 await page.click('#apply-stock-pose');
};
